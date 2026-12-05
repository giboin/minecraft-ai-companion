import 'dart:async';
import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:http/http.dart' as http;
import 'package:mindmine/shared/services/helper_process/helper_process_service.dart';

const _healthPollInterval = Duration(milliseconds: 500);
const _healthRequestTimeout = Duration(seconds: 2);

class ModelServerException implements Exception {
  const ModelServerException(this.lastLogLine);

  final String lastLogLine;

  @override
  String toString() => 'The model server stopped: $lastLogLine';
}

class ModelServerPortBusyException extends ModelServerException {
  const ModelServerPortBusyException(int port)
    : super('Another program uses the port $port');
}

class ModelServerService {
  ModelServerService({
    required this.executable,
    required this.processIdFile,
    required this.port,
    required this.contextSize,
    required this._client,
    required this._processes,
  });

  final File executable;
  final File processIdFile;
  final int port;
  final int contextSize;
  final http.Client _client;
  final HelperProcessService _processes;

  HelperProcess? _process;
  Future<void> _lastStop = Future.value();

  Uri get _baseUri => Uri(scheme: 'http', host: '127.0.0.1', port: port);

  Future<void> start(String modelPath) async {
    await stop();
    await _stopServerOfLastRun();
    if (await _isPortBusy()) throw ModelServerPortBusyException(port);
    if (!executable.existsSync()) {
      throw ModelServerException('${executable.path} is missing');
    }

    final process = await _startProcess(modelPath);
    _process = process;

    await Future.any([_waitUntilHealthy(process), _failAtExit(process)]);
  }

  Future<void> waitForExit() async {
    final process = _process;
    if (process != null) await _failAtExit(process);
  }

  Future<void> stop() {
    final process = _process;
    if (process == null) return _lastStop;
    _process = null;
    final stop = _stop(process);
    _lastStop = stop;

    return stop;
  }

  Future<bool> _isPortBusy() async {
    try {
      final socket = await ServerSocket.bind(_baseUri.host, port);
      await socket.close();

      return false;
    } on SocketException {
      return true;
    }
  }

  Future<HelperProcess> _startProcess(String modelPath) async {
    try {
      final process = await _processes.start(
        executable.path,
        [
          '--model',
          modelPath,
          '--host',
          _baseUri.host,
          '--port',
          '$port',
          '--ctx-size',
          '$contextSize',
        ].lock,
      );
      if (Platform.isWindows) {
        await processIdFile.writeAsString('${process.processId}');
      }

      return process;
    } on IOException catch (exception, stackTrace) {
      Error.throwWithStackTrace(ModelServerException('$exception'), stackTrace);
    }
  }

  Future<void> _stop(HelperProcess process) async {
    await process.stop();
    if (processIdFile.existsSync()) await processIdFile.delete();
  }

  Future<void> _failAtExit(HelperProcess process) async {
    await process.exitCode;
    if (_process == process) _process = null;

    throw ModelServerException(process.lastLogLine);
  }

  Future<void> _waitUntilHealthy(HelperProcess process) async {
    while (_process == process && !await _isHealthy()) {
      await Future<void>.delayed(_healthPollInterval);
    }
  }

  Future<bool> _isHealthy() async {
    try {
      final response = await _client
          .get(_baseUri.resolve('/health'))
          .timeout(_healthRequestTimeout);

      return response.statusCode == HttpStatus.ok;
    } on Exception {
      return false;
    }
  }

  Future<void> _stopServerOfLastRun() async {
    if (!processIdFile.existsSync()) return;
    final processId = int.tryParse(await processIdFile.readAsString());
    await processIdFile.delete();
    if (processId == null || !await _isLlamaServerOnPort()) return;
    // ignore: mindmine_lints/avoid_comments, a workaround
    // Windows has no shell that stops the server of an app that stopped.
    Process.killPid(processId, .sigkill);
    await Future<void>.delayed(_healthPollInterval);
  }

  Future<bool> _isLlamaServerOnPort() async {
    try {
      final response = await _client
          .get(_baseUri.resolve('/props'))
          .timeout(_healthRequestTimeout);

      return response.body.contains('build_info');
    } on Exception {
      return false;
    }
  }
}
