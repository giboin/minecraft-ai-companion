import 'dart:io';

import 'package:path/path.dart' as path;

const _macOs = 'macos';
const _windows = 'windows';
const _macOsHelpersFolder = 'Helpers';
const _serverFolder = 'llama';
const _serverName = 'llama-server';
const _windowsExecutableExtension = '.exe';

File bundledModelServerExecutable() {
  final executableDirectory = File(Platform.resolvedExecutable).parent;

  return File(switch (Platform.operatingSystem) {
    _macOs => path.join(
      executableDirectory.parent.path,
      _macOsHelpersFolder,
      _serverFolder,
      _serverName,
    ),
    _windows => path.join(
      executableDirectory.path,
      _serverFolder,
      '$_serverName$_windowsExecutableExtension',
    ),
    _ => path.join(executableDirectory.path, _serverFolder, _serverName),
  });
}
