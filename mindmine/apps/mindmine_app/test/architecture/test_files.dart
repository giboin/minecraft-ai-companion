import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';

const _testFileSuffix = '_test.dart';

IList<String> readTestFilePaths() => [
  for (final file in Directory('test').listSync(recursive: true))
    if (file is File && file.path.endsWith(_testFileSuffix))
      file.path.substring('test/'.length),
].lock;

String? testedFilePathOf(String testPath, {required String packageName}) {
  final pathWithoutSuffix = testPath.substring(
    0,
    testPath.length - _testFileSuffix.length,
  );
  final nameStart = pathWithoutSuffix.lastIndexOf('/') + 1;
  final folder = pathWithoutSuffix.substring(0, nameStart);
  final testName = pathWithoutSuffix.substring(nameStart);
  final nameWords = testName.split('_');
  final testSource = File('test/$testPath').readAsStringSync();

  bool isTestedFile(String fileName) =>
      File('lib/$folder$fileName.dart').existsSync() &&
      (fileName == testName ||
          testSource.contains("'package:$packageName/$folder$fileName.dart'"));

  return Iterable.generate(
        nameWords.length,
        (droppedWordCount) =>
            nameWords.take(nameWords.length - droppedWordCount).join('_'),
      )
      .where(isTestedFile)
      .map((fileName) => 'lib/$folder$fileName.dart')
      .firstOrNull;
}
