import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

const _healthPollInterval = Duration(milliseconds: 500);
const _healthRequestTimeout = Duration(seconds: 2);
const _stopTimeout = Duration(seconds: 10);
const _noLogLine = '';
const _shell = '/bin/sh';

// ignore: mindmine_lints/avoid_comments, a workaround
// The shell stops the server when the app closes its standard input, because
// the macOS sandbox lets no later run stop a server that an app left.
const _stopAtInputEndScript = r'''
"$@" &
server=$!
exec 3<&0
{
  read -r _ <&3
  kill "$server" 2>/dev/null
  sleep 5
  kill -9 "$server" 2>/dev/null
} &
wait "$server"
status=$?
kill $! 2>/dev/null
exit $status
''';
const _logDecoder = Utf8Decoder(allowMalformed: true);

class ModelServerException implements Exception {
  const ModelServerException(this.lastLogLine);

  final String lastLogLine;

  @override
  String toString() => 'The model server stopped: $lastLogLine';
}

class ModelServerService {
  ModelServerService({
    required this.executable,
    required this.processIdFile,
    required this.port,
    required this.contextSize,
    required this._client,
  });

  final File executable;
  final File processIdFile;
  final int port;
  final int contextSize;
  final http.Client _client;

  Process? _process;
  Future<void> _lastStop = Future.value();
  String _lastLogLine = _noLogLine;

  Uri get _baseUri => Uri(scheme: 'http', host: '127.0.0.1', port: port);

  Future<void> start(String modelPath) async {
    await stop();
    await _stopServerOfLastRun();
    _lastLogLine = _noLogLine;
    if (!executable.existsSync()) {
      throw ModelServerException('${executable.path} is missing');
    }

    final process = await _startProcess(modelPath);
    _process = process;
    _keepLastLogLine(process.stdout.transform(_logDecoder));
    _keepLastLogLine(process.stderr.transform(_logDecoder));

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

  Future<Process> _startProcess(String modelPath) async {
    final arguments = [
      '--model',
      modelPath,
      '--host',
      _baseUri.host,
      '--port',
      '$port',
      '--ctx-size',
      '$contextSize',
    ];
    try {
      if (!Platform.isWindows) {
        return await Process.start(_shell, [
          '-c',
          _stopAtInputEndScript,
          _shell,
          executable.path,
          ...arguments,
        ]);
      }
      final process = await Process.start(executable.path, arguments);
      await processIdFile.writeAsString('${process.pid}');

      return process;
    } on IOException catch (exception, stackTrace) {
      Error.throwWithStackTrace(ModelServerException('$exception'), stackTrace);
    }
  }

  Future<void> _stop(Process process) async {
    if (Platform.isWindows) {
      process.kill();
    } else {
      await process.stdin.close();
    }
    await process.exitCode.timeout(
      _stopTimeout,
      onTimeout: () {
        process.kill(.sigkill);

        return process.exitCode;
      },
    );
    if (processIdFile.existsSync()) await processIdFile.delete();
  }

  void _keepLastLogLine(Stream<String> output) {
    unawaited(
      output
          .transform(const LineSplitter())
          .where((line) => line.trim().isNotEmpty)
          .forEach((line) => _lastLogLine = line.trim()),
    );
  }

  Future<void> _failAtExit(Process process) async {
    await process.exitCode;
    if (_process == process) _process = null;

    throw ModelServerException(_lastLogLine);
  }

  Future<void> _waitUntilHealthy(Process process) async {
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
