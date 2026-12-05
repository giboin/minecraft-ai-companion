import 'dart:io';

import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:http/http.dart' as http;
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';
import 'package:path/path.dart' as path;

const _modelExtension = '.gguf';
const _visionProjectorPrefix = 'mmproj';
const _sandboxContainersPath = '/Library/Containers/';
const _partialDownloadExtension = '.part';
const _progressStepBytes = 8 * 1024 * 1024;

class ModelDownloadException implements Exception {
  const ModelDownloadException(this.statusCode);

  final int statusCode;

  @override
  String toString() => 'The model download failed with status $statusCode';
}

// ignore: mindmine_lints/avoid_comments, a workaround
// The home of a macOS app in the sandbox is its container: the folder of
// LM Studio is in the home of the user.
Directory? lmStudioModelsDirectory(IMap<String, String> environment) {
  final home = environment['HOME'] ?? environment['USERPROFILE'];
  if (home == null) return null;
  final containersStart = home.indexOf(_sandboxContainersPath);
  final userHome = containersStart < 0
      ? home
      : home.substring(0, containersStart);

  return Directory(path.join(userHome, '.lmstudio', 'models'));
}

class ModelFilesService {
  const ModelFilesService({
    required this.directory,
    required this.readOnlyDirectories,
    required this._client,
  });

  final Directory directory;
  final IList<Directory> readOnlyDirectories;
  final http.Client _client;

  Future<IList<LocalModel>> readModels() async {
    final modelsOfDirectories = await Future.wait(
      [directory, ...readOnlyDirectories].map(_readModelsOf),
    );

    final models = modelsOfDirectories
        .expand((directoryModels) => directoryModels)
        .toList();
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The last entry of a name wins in a map: the app folder goes last.
    final modelOfName = {
      for (final model in models.reversed) model.name: model,
    };

    return modelOfName.values
        .sortedBy((model) => model.name.toLowerCase())
        .lock;
  }

  Future<IList<LocalModel>> _readModelsOf(Directory modelsDirectory) async {
    try {
      final entities = await modelsDirectory.list(recursive: true).toList();

      return entities.whereType<File>().where(_isModel).map(_modelOf).toIList();
    } on FileSystemException {
      return const IList.empty();
    }
  }

  bool _isModel(File file) =>
      path.extension(file.path) == _modelExtension &&
      !path.basename(file.path).startsWith(_visionProjectorPrefix);

  Future<LocalModel> importModel(String sourcePath) async {
    await directory.create(recursive: true);
    final file = await File(sourcePath)
        .copy(path.join(directory.path, path.basename(sourcePath)));

    return _modelOf(file);
  }

  Stream<ModelDownload> download(Uri uri, {required String fileName}) async* {
    await directory.create(recursive: true);
    final modelPath = path.join(directory.path, fileName);
    final partialFile = File('$modelPath$_partialDownloadExtension');
    final partialBytes = partialFile.existsSync()
        ? partialFile.lengthSync()
        : 0;
    final request = http.Request('GET', uri);
    if (partialBytes > 0) request.headers['range'] = 'bytes=$partialBytes-';
    final response = await _client.send(request);
    final isResumed = response.statusCode == HttpStatus.partialContent;
    if (response.statusCode != HttpStatus.ok && !isResumed) {
      // ignore: mindmine_lints/avoid_comments, a workaround
      // A partial file that the server refuses to resume blocks each retry.
      if (partialBytes > 0) await partialFile.delete();
      throw ModelDownloadException(response.statusCode);
    }

    final resumedBytes = isResumed ? partialBytes : 0;
    final totalBytes = resumedBytes + (response.contentLength ?? 0);
    final sink = partialFile.openWrite(mode: isResumed ? .append : .write);
    var receivedBytes = resumedBytes;
    yield ModelDownload(receivedBytes: receivedBytes, totalBytes: totalBytes);
    try {
      await for (final chunk in response.stream) {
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
    await partialFile.rename(modelPath);
    yield ModelDownload(receivedBytes: receivedBytes, totalBytes: totalBytes);
  }

  LocalModel _modelOf(File file) => LocalModel(
    name: path.basenameWithoutExtension(file.path),
    path: file.path,
  );
}
