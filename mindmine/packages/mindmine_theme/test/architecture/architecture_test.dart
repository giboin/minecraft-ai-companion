import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'test_files.dart';

const _forbiddenPackages = {
  'mindmine',
  'flutter_riverpod',
  'riverpod',
  'riverpod_annotation',
  'mmkv',
  'go_router',
  'flutter_localizations',
  'intl',
};

const _packageName = 'mindmine_theme';

const _testSuitesWithoutTestedFile = ['architecture/'];

final _importedPackagePattern = RegExp(
  r"^import 'package:(\w+)/",
  multiLine: true,
);

void main() {
  group('Architecture', () {
    test('keeps the theme free of data, navigation and translation', () {
      final forbiddenImports = [
        for (final file in Directory('lib').listSync(recursive: true))
          if (file is File && file.path.endsWith('.dart'))
            for (final match in _importedPackagePattern.allMatches(
              file.readAsStringSync(),
            ))
              if (match.group(1) case final packageName?
                  when _forbiddenPackages.contains(packageName))
                '${file.path} -> $packageName',
      ];

      expect(forbiddenImports, isEmpty);
    });

    test('links each test file by its path to the file it tests', () {
      final testFilesWithoutTestedFile = [
        for (final testPath in readTestFilePaths())
          if (!_testSuitesWithoutTestedFile.any(testPath.startsWith) &&
              testedFilePathOf(testPath, packageName: _packageName) == null)
            testPath,
      ];

      expect(testFilesWithoutTestedFile, isEmpty);
    });
  });
}
