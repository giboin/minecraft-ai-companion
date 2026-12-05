import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/shared/services/helper_process/helper_process_service.dart';
import 'package:path/path.dart' as path;

const _entryFileName = 'main.js';
const _portVariable = 'MINDSERVER_PORT';
const _settingsVariable = 'SETTINGS_JSON';
// ignore: mindmine_lints/avoid_comments, a workaround
// The settings file of the bot starts its own agents: the player creates the
// agents of the app.
const _settingsWithNoAgent = '{"profiles":[],"auto_open_ui":false}';

class BotServerException implements Exception {
  const BotServerException(this.lastLogLine);

  final String lastLogLine;

  @override
  String toString() => 'The bot server stopped: $lastLogLine';
}

class BotServerService {
  BotServerService({
    required this.node,
    required this.botDirectory,
    required this.dataDirectory,
    required this.port,
    required this._processes,
  });

  final File node;
  final Directory botDirectory;
  final Directory dataDirectory;
  final int port;
  final HelperProcessService _processes;

  HelperProcess? _process;
  Future<void> _lastStop = Future.value();
  int _startCount = 0;

  Future<void> start() async {
    await stop();
    final startNumber = _startCount;
    final entryFile = File(path.join(botDirectory.path, _entryFileName));
    final missingFile = [
      node,
      entryFile,
    ].where((file) => !file.existsSync()).firstOrNull;
    if (missingFile != null) {
      throw BotServerException('${missingFile.path} is missing');
    }

    try {
      // ignore: mindmine_lints/avoid_comments, a workaround
      // The bot writes its memory in its working folder, and the folder of
      // the app accepts no change.
      await dataDirectory.create(recursive: true);
      final process = await _processes.start(
        node.path,
        [entryFile.path].lock,
        workingDirectory: dataDirectory.path,
        environment: {
          _portVariable: '$port',
          _settingsVariable: _settingsWithNoAgent,
        }.lock,
      );
      // ignore: mindmine_lints/avoid_comments, a workaround
      // A stop or another start came while the process started: no one
      // would stop this process.
      if (startNumber != _startCount) {
        await process.stop();

        return;
      }
      _process = process;
    } on IOException catch (exception, stackTrace) {
      Error.throwWithStackTrace(BotServerException('$exception'), stackTrace);
    }
  }

  Future<void> waitForExit() async {
    final process = _process;
    if (process == null) return;
    await process.exitCode;
    if (_process == process) _process = null;

    throw BotServerException(process.lastLogLine);
  }

  Future<void> stop() {
    _startCount++;
    final process = _process;
    if (process == null) return _lastStop;
    _process = null;

    return _lastStop = process.stop();
  }
}
