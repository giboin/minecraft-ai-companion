import 'dart:ffi';
import 'dart:io';

const _release = 'b13004';
const _releasesUrl = 'https://github.com/ggml-org/llama.cpp/releases/download';
const _keptFilePattern =
    r'^(llama-server(\.exe)?|LICENSE.*|.*\.dylib|.*\.dll|.*\.so(\..*)?)$';

String? _archiveOf(Abi abi) => switch (abi) {
  Abi.macosArm64 => 'llama-$_release-bin-macos-arm64.tar.gz',
  Abi.macosX64 => 'llama-$_release-bin-macos-x64.tar.gz',
  Abi.linuxX64 => 'llama-$_release-bin-ubuntu-vulkan-x64.tar.gz',
  Abi.linuxArm64 => 'llama-$_release-bin-ubuntu-vulkan-arm64.tar.gz',
  Abi.windowsX64 => 'llama-$_release-bin-win-vulkan-x64.zip',
  Abi.windowsArm64 => 'llama-$_release-bin-win-vulkan-arm64.zip',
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
  final archive = _archiveOf(Abi.current());
  if (archive == null) {
    stderr.writeln('No llama-server build for ${Abi.current()}');
    exitCode = 1;

    return;
  }

  final separator = Platform.pathSeparator;
  final target = Directory('${Platform.operatingSystem}${separator}llama')
      .absolute;
  if (target.existsSync()) await target.delete(recursive: true);
  await target.create(recursive: true);
  final archivePath = '${target.path}$separator$archive';

  stdout.writeln('Download of $archive');
  await _run('curl', [
    '--fail',
    '--location',
    '--silent',
    '--show-error',
    '--output',
    archivePath,
    '$_releasesUrl/$_release/$archive',
  ]);
  // ignore: mindmine_lints/avoid_comments, a workaround
  // Some archives hold one folder with the files, and some hold the files.
  final listing = await Process.run('tar', ['-tf', archivePath]);
  final topNames = '${listing.stdout}'
      .split('\n')
      .where((entry) => entry.trim().isNotEmpty)
      .map((entry) => entry.replaceFirst(RegExp(r'^\./'), '').split('/').first)
      .toSet();
  await _run('tar', [
    '-xf',
    archivePath,
    '-C',
    target.path,
    if (topNames.length == 1) '--strip-components=1',
  ]);
  await File(archivePath).delete();

  final keptFile = RegExp(_keptFilePattern);
  for (final entity in target.listSync(followLinks: false)) {
    final name = entity.uri.pathSegments.lastWhere(
      (segment) => segment.isNotEmpty,
    );
    if (!keptFile.hasMatch(name)) entity.deleteSync(recursive: true);
  }
  stdout.writeln('llama-server $_release is in ${target.path}');
}
