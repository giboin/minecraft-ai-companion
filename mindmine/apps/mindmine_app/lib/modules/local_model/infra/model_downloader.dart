import 'dart:io';
import 'dart:isolate';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';

const partialFileExtension = '.part';
const _progressStepBytes = 8 * 1024 * 1024;
const downloadEndMessage = 'download end';

class ModelDownloadStoppedException implements Exception {
  const ModelDownloadStoppedException(this.reason);

  final String reason;

  @override
  String toString() => 'The download stopped: $reason';
}

class ModelDownloadException implements Exception {
  const ModelDownloadException(this.statusCode);

  final int statusCode;

  @override
  String toString() => 'The model download failed with status $statusCode';
}

// ignore: mindmine_lints/avoid_comments, a workaround
// A closure of an async* method holds its ports: the isolate refuses them.
Future<void> downloadInIsolate(
  http.Client Function() createClient,
  SendPort progressPort,
  Uri uri,
  String modelPath,
) =>
    compute(
      _downloadModel,
      _DownloadOrder(createClient, progressPort, uri, modelPath),
    ).catchError(
      (Object error) => throw ModelDownloadStoppedException('$error'),
      // ignore: mindmine_lints/avoid_comments, a workaround
      // An isolate that dies throws an Error: the app shows an Exception.
      test: (error) => error is RemoteError,
    );

Future<void> _downloadModel(_DownloadOrder order) => _ModelDownloader(
  order.createClient(),
  order.progressPort,
).download(order.uri, order.modelPath);

class _DownloadOrder {
  const _DownloadOrder(
    this.createClient,
    this.progressPort,
    this.uri,
    this.modelPath,
  );

  final http.Client Function() createClient;
  final SendPort progressPort;
  final Uri uri;
  final String modelPath;
}

class _ModelDownloader {
  const _ModelDownloader(this._client, this._progressPort);

  final http.Client _client;
  final SendPort _progressPort;

  Future<void> download(Uri uri, String modelPath) async {
    try {
      await _download(uri, modelPath);
    } finally {
      _client.close();
      _progressPort.send(downloadEndMessage);
    }
  }

  Future<void> _download(Uri uri, String modelPath) async {
    final partialFile = _partialFileOf(modelPath);
    final partialBytes = partialFile.existsSync()
        ? partialFile.lengthSync()
        : 0;
    final response = await _client.send(_requestAfter(uri, partialBytes));
    final isResumed = response.statusCode == HttpStatus.partialContent;
    final contentLength = response.contentLength;
    final resumedBytes = isResumed ? partialBytes : 0;
    final totalBytes = contentLength == null ? 0 : resumedBytes + contentLength;

    if (_isCompleteAlready(response, partialBytes)) {
      _progressPort.send(
        ModelDownload(receivedBytes: partialBytes, totalBytes: partialBytes),
      );
    } else if (response.statusCode != HttpStatus.ok && !isResumed) {
      // ignore: mindmine_lints/avoid_comments, a workaround
      // A partial file that the server refuses to resume blocks each retry.
      if (partialBytes > 0) await partialFile.delete();
      throw ModelDownloadException(response.statusCode);
    } else {
      await _write(
        response.stream,
        partialFile.openWrite(mode: isResumed ? .append : .write),
        resumedBytes: resumedBytes,
        totalBytes: totalBytes,
      ).forEach(_progressPort.send);
    }
    await partialFile.rename(modelPath);
  }

  File _partialFileOf(String modelPath) =>
      File(modelPath + partialFileExtension);

  http.Request _requestAfter(Uri uri, int partialBytes) {
    final request = http.Request('GET', uri);
    if (partialBytes > 0) request.headers['range'] = 'bytes=$partialBytes-';

    return request;
  }

  bool _isCompleteAlready(http.StreamedResponse response, int partialBytes) =>
      response.statusCode == HttpStatus.requestedRangeNotSatisfiable &&
      response.headers['content-range'] == 'bytes */$partialBytes';

  Stream<ModelDownload> _write(
    http.ByteStream chunks,
    IOSink sink, {
    required int resumedBytes,
    required int totalBytes,
  }) async* {
    var receivedBytes = resumedBytes;
    yield ModelDownload(receivedBytes: receivedBytes, totalBytes: totalBytes);
    try {
      await for (final chunk in chunks) {
        sink.add(chunk);
        final previousStep = receivedBytes ~/ _progressStepBytes;
        receivedBytes += chunk.length;
        if (receivedBytes ~/ _progressStepBytes != previousStep) {
          // ignore: mindmine_lints/avoid_comments, a workaround
          // The sink keeps in memory what the disk did not write yet.
          await sink.flush();
          yield ModelDownload(
            receivedBytes: receivedBytes,
            totalBytes: totalBytes,
          );
        }
      }
    } finally {
      await sink.close();
    }
    yield ModelDownload(receivedBytes: receivedBytes, totalBytes: totalBytes);
  }
}
