import 'dart:ffi';
import 'dart:io';

import 'package:path/path.dart' as path;

// ignore: mindmine_lints/avoid_comments, a workaround
// The version of the tests of the bot: the bot imports its TypeScript files
// as they are, which an older Node refuses.
const _version = 'v26.13.0';
const _distUrl = 'https://nodejs.org/dist';
const _licenseFile = 'LICENSE';
const _unixNodeFile = 'bin/node';
const _windowsNodeFile = 'node.exe';

String? _platformOf(Abi abi) => switch (abi) {
  Abi.macosArm64 => 'darwin-arm64',
  Abi.macosX64 => 'darwin-x64',
  Abi.linuxX64 => 'linux-x64',
  Abi.linuxArm64 => 'linux-arm64',
  Abi.windowsX64 => 'win-x64',
  Abi.windowsArm64 => 'win-arm64',
  _ => null,
};

Future<void> _run(String executable, Iterable<String> arguments) async {
  final argumentList = arguments.toList();
  final result = await Process.run(executable, argumentList);
  if (result.exitCode != 0) {
    throw ProcessException(executable, argumentList, '${result.stderr}');
  }
}

Future<void> main() async {
  final platform = _platformOf(Abi.current());
  if (platform == null) {
    stderr.writeln('No Node build for ${Abi.current()}');
    exitCode = 1;

    return;
  }

  // ignore: mindmine_lints/avoid_comments, a workaround
  // The Windows archive is a zip with node.exe at its root, the others hold
  // bin/node.
  final isWindows = Platform.isWindows;
  final folder = 'node-$_version-$platform';
  final archive = isWindows ? '$folder.zip' : '$folder.tar.gz';
  final nodeFile = isWindows ? _windowsNodeFile : _unixNodeFile;
  final target = Directory(path.join(Platform.operatingSystem, 'node'))
      .absolute;
  if (target.existsSync()) await target.delete(recursive: true);
  await target.create(recursive: true);
  final archivePath = path.join(target.path, archive);

  stdout.writeln('Download of $archive');
  await _run('curl', [
    '--fail',
    '--location',
    '--silent',
    '--show-error',
    '--output',
    archivePath,
    '$_distUrl/$_version/$archive',
  ]);
  await _run('tar', [
    '-xf',
    archivePath,
    '-C',
    target.path,
    '--strip-components=1',
    for (final file in [nodeFile, _licenseFile]) '$folder/$file',
  ]);
  await File(archivePath).delete();
  if (!isWindows) {
    await File(path.join(target.path, 'bin', 'node'))
        .rename(path.join(target.path, 'node'));
    await Directory(path.join(target.path, 'bin')).delete();
  }
  stdout.writeln('Node $_version is in ${target.path}');
}
