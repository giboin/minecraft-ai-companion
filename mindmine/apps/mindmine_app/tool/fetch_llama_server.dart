import 'dart:ffi';
import 'dart:io';

import 'package:path/path.dart' as path;

const _release = 'b13004';
const _releasesUrl = 'https://github.com/ggml-org/llama.cpp/releases/download';
final _keptFilePattern = RegExp(
  r'^(llama-server(\.exe)?|LICENSE.*|.*\.dylib|.*\.dll|.*\.so(\..*)?)$',
);

String? _archiveOf(Abi abi) => switch (abi) {
  Abi.macosArm64 => 'llama-$_release-bin-macos-arm64.tar.gz',
  Abi.macosX64 => 'llama-$_release-bin-macos-x64.tar.gz',
  Abi.linuxX64 => 'llama-$_release-bin-ubuntu-vulkan-x64.tar.gz',
  Abi.linuxArm64 => 'llama-$_release-bin-ubuntu-vulkan-arm64.tar.gz',
  Abi.windowsX64 => 'llama-$_release-bin-win-vulkan-x64.zip',
  Abi.windowsArm64 => 'llama-$_release-bin-win-vulkan-arm64.zip',
  _ => null,
};

Future<String> _run(String executable, Iterable<String> arguments) async {
  final argumentList = arguments.toList();
  final result = await Process.run(executable, argumentList);
  if (result.exitCode != 0) {
    throw ProcessException(executable, argumentList, '${result.stderr}');
  }

  return '${result.stdout}';
}

Future<void> _download(String archive, String archivePath) => _run('curl', [
  '--fail',
  '--location',
  '--silent',
  '--show-error',
  '--output',
  archivePath,
  '$_releasesUrl/$_release/$archive',
]);

Future<bool> _hasOneTopFolder(String archivePath) async {
  final listing = await _run('tar', ['-tf', archivePath]);
  final topNames = listing
      .split('\n')
      .map((entry) => entry.replaceFirst(RegExp(r'^\./'), ''))
      .where((entry) => entry.isNotEmpty)
      .map((entry) => path.posix.split(entry).firstOrNull)
      .toSet();

  return topNames.length == 1;
}

// ignore: mindmine_lints/avoid_comments, a workaround
// Some archives hold one folder with the files, and some hold the files.
Future<void> _extract(String archivePath, Directory target) async {
  await _run('tar', [
    '-xf',
    archivePath,
    '-C',
    target.path,
    if (await _hasOneTopFolder(archivePath)) '--strip-components=1',
  ]);
}

void _deleteOtherFiles(Directory target) {
  target
      .listSync(followLinks: false)
      .where((entity) => !_keptFilePattern.hasMatch(path.basename(entity.path)))
      .forEach((entity) => entity.deleteSync(recursive: true));
}

Future<void> main() async {
  final archive = _archiveOf(Abi.current());
  if (archive == null) {
    stderr.writeln('No llama-server build for ${Abi.current()}');
    exitCode = 1;

    return;
  }

  final target = Directory(path.join(Platform.operatingSystem, 'llama'))
      .absolute;
  if (target.existsSync()) await target.delete(recursive: true);
  await target.create(recursive: true);
  final archivePath = path.join(target.path, archive);

  stdout.writeln('Download of $archive');
  await _download(archive, archivePath);
  await _extract(archivePath, target);
  await File(archivePath).delete();
  _deleteOtherFiles(target);
  stdout.writeln('llama-server $_release is in ${target.path}');
}
