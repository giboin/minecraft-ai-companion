import 'dart:io';

import 'package:path/path.dart' as path;

const _macOs = 'macos';
const _windows = 'windows';
const _macOsHelpersFolder = 'Helpers';
const _macOsResourcesFolder = 'Resources';
const _windowsExecutableExtension = '.exe';

Directory get _executableDirectory => File(Platform.resolvedExecutable).parent;

File bundledHelperExecutable({required String folder, required String name}) {
  final executableDirectory = _executableDirectory;

  return File(switch (Platform.operatingSystem) {
    _macOs => path.join(
      executableDirectory.parent.path,
      _macOsHelpersFolder,
      folder,
      name,
    ),
    _windows => path.join(
      executableDirectory.path,
      folder,
      '$name$_windowsExecutableExtension',
    ),
    _ => path.join(executableDirectory.path, folder, name),
  });
}

Directory bundledResourceDirectory(String name) {
  final executableDirectory = _executableDirectory;

  return Directory(switch (Platform.operatingSystem) {
    _macOs => path.join(
      executableDirectory.parent.path,
      _macOsResourcesFolder,
      name,
    ),
    _ => path.join(executableDirectory.path, name),
  });
}
