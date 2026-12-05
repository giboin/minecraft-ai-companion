import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

const _healthPollInterval = Duration(milliseconds: 500);
const _healthRequestTimeout = Duration(seconds: 2);
const _stopTimeout = Duration(seconds: 5);
const _noLogLine = '';
const _shell = '/bin/sh';

// ignore: mindmine_lints/avoid_comments, a workaround
// An app that stops with no exit request leaves its server on the port, and
// the macOS sandbox lets no later run stop it. The shell stops the server when
// its standard input closes: the system closes it when the app stops.
const _stopAtInputEndScript = r'''
"$@" &
server=$!
exec 3<&0
{ read -r _ <&3; kill "$server" 2>/dev/null; } &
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
  String _lastLogLine = _noLogLine;

  Uri get _baseUri => Uri(scheme: 'http', host: '127.0.0.1', port: port);

  Future<void> start(String modelPath) async {
    await stop();
    await _stopServerOfLastRun();
    if (!executable.existsSync()) {
      throw ModelServerException('${executable.path} is missing');
    }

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
    final process = Platform.isWindows
        ? await Process.start(executable.path, arguments)
        : await Process.start(_shell, [
            '-c',
            _stopAtInputEndScript,
            _shell,
            executable.path,
            ...arguments,
          ]);
    _process = process;
    if (Platform.isWindows) await processIdFile.writeAsString('${process.pid}');
    _keepLastLogLine(process.stdout.transform(_logDecoder));
    _keepLastLogLine(process.stderr.transform(_logDecoder));

    await Future.any([_waitUntilHealthy(process), _failAtExit(process)]);
  }

  Future<void> waitForExit() async {
    final process = _process;
    if (process != null) await _failAtExit(process);
  }

  Future<void> stop() async {
    final process = _process;
    if (process == null) return;
    _process = null;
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

  // ignore: mindmine_lints/avoid_comments, a workaround
  // Windows has no shell to stop the server with the app: the next run stops
  // it. The `/props` route tells that the port holds a llama-server, so that
  // the process id of the file is not the one of another program.
  Future<void> _stopServerOfLastRun() async {
    if (!processIdFile.existsSync()) return;
    final processId = int.tryParse(await processIdFile.readAsString());
    await processIdFile.delete();
    if (processId == null || !await _isLlamaServerOnPort()) return;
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
