import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';

const _stopTimeout = Duration(seconds: 10);
const _noLogLine = '';
const _shell = '/bin/sh';

// ignore: mindmine_lints/avoid_comments, a workaround
// The shell stops the helper when the app closes its standard input, because
// the macOS sandbox lets no later run stop a helper that an app left.
const _stopAtInputEndScript = r'''
"$@" &
helper=$!
exec 3<&0
{
  read -r _ <&3
  kill "$helper" 2>/dev/null
  sleep 5
  kill -9 "$helper" 2>/dev/null
} &
wait "$helper"
status=$?
kill $! 2>/dev/null
exit $status
''';
const _logDecoder = Utf8Decoder(allowMalformed: true);

class HelperProcess {
  HelperProcess(this._process) {
    _keepLastLogLine(_process.stdout.transform(_logDecoder));
    _keepLastLogLine(_process.stderr.transform(_logDecoder));
  }

  final Process _process;

  String _lastLogLine = _noLogLine;

  String get lastLogLine => _lastLogLine;

  int get processId => _process.pid;

  Future<int> get exitCode => _process.exitCode;

  Future<void> stop() async {
    if (Platform.isWindows) {
      _process.kill();
    } else {
      await _process.stdin.close();
    }
    await exitCode.timeout(
      _stopTimeout,
      onTimeout: () {
        _process.kill(.sigkill);

        return exitCode;
      },
    );
  }

  void _keepLastLogLine(Stream<String> output) {
    unawaited(
      output
          .transform(const LineSplitter())
          .where((line) => line.trim().isNotEmpty)
          .forEach((line) => _lastLogLine = line.trim()),
    );
  }
}

class HelperProcessService {
  const HelperProcessService();

  Future<HelperProcess> start(
    String executable,
    IList<String> arguments, {
    String? workingDirectory,
    IMap<String, String> environment = const IMap.empty(),
  }) async {
    final process = Platform.isWindows
        ? await Process.start(
            executable,
            arguments.unlockView,
            workingDirectory: workingDirectory,
            environment: environment.unlockView,
          )
        : await Process.start(
            _shell,
            ['-c', _stopAtInputEndScript, _shell, executable, ...arguments],
            workingDirectory: workingDirectory,
            environment: environment.unlockView,
          );

    return HelperProcess(process);
  }
}
