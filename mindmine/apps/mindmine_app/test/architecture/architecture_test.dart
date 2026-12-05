import 'package:flutter_test/flutter_test.dart';

import 'source_files.dart';
import 'test_files.dart';

const _packageName = 'mindmine';

const _debugModule = 'cheatcodes';

const _maximumFilesInViewFolder = 10;

const _importsAllowedFromModules = [
  'app/navigation/routes.dart',
  'app/config/',
];

const _testSuitesWithoutTestedFile = ['architecture/', 'accessibility/'];

const _allowedImportsOfLayer = {
  ModuleLayer.view: {
    ModuleLayer.view,
    ModuleLayer.usecases,
    ModuleLayer.infra,
    ModuleLayer.models,
  },
  ModuleLayer.usecases: {
    ModuleLayer.usecases,
    ModuleLayer.infra,
    ModuleLayer.models,
  },
  ModuleLayer.infra: {ModuleLayer.infra, ModuleLayer.models},
  ModuleLayer.models: {ModuleLayer.models},
};

void main() {
  final sourceFiles = readHandWrittenSourceFiles();

  List<String> importsWhere(
    bool Function(String filePath, String importedPath) isForbidden,
  ) => [
    for (final file in sourceFiles)
      for (final importedPath in file.importedPaths)
        if (isForbidden(file.path, importedPath))
          '${file.path} -> $importedPath',
  ];

  group('Architecture', () {
    test('links each test file by its path to the file it tests', () {
      final testFilesWithoutTestedFile = [
        for (final testPath in readTestFilePaths())
          if (!_testSuitesWithoutTestedFile.any(testPath.startsWith) &&
              testedFilePathOf(testPath, packageName: _packageName) == null)
            testPath,
      ];

      expect(testFilesWithoutTestedFile, isEmpty);
    });

    test('keeps shared free of app and modules imports', () {
      expect(
        importsWhere(
          (filePath, importedPath) =>
              isInShared(filePath) &&
              (isInApp(importedPath) || moduleNameOf(importedPath) != null),
        ),
        isEmpty,
      );
    });

    test('puts in shared only the code that two consumers use', () {
      final sharedUnits = {
        for (final file in sourceFiles)
          if (isInShared(file.path)) sharedUnitOf(file.path),
      };

      bool importsOneOf(SourceFile file, Set<String> targetSharedUnits) =>
          file.importedPaths.any(
            (importedPath) =>
                isInShared(importedPath) &&
                targetSharedUnits.contains(sharedUnitOf(importedPath)),
          );

      Set<String> sharedUnitsThatImport(Set<String> targetSharedUnits) => {
        for (final file in sourceFiles)
          if (isInShared(file.path) && importsOneOf(file, targetSharedUnits))
            sharedUnitOf(file.path),
      };

      Set<String> sharedUnitsThatReach(String sharedUnit) =>
          // ignore: mindmine_lints/avoid_comments, a workaround
          // A chain of shared imports has fewer steps than the number of
          // shared units, so this number of passes reaches all of them.
          Iterable<int>.generate(sharedUnits.length).fold({
            sharedUnit,
          }, (reached, _) => {...reached, ...sharedUnitsThatImport(reached)});

      Set<String> consumersOf(String sharedUnit) {
        final reachedSharedUnits = sharedUnitsThatReach(sharedUnit);
        return {
          for (final file in sourceFiles)
            if (importsOneOf(file, reachedSharedUnits))
              if (isInApp(file.path)) 'app' else ?moduleNameOf(file.path),
        };
      }

      expect([
        for (final sharedUnit in sharedUnits)
          if (consumersOf(sharedUnit).length < 2)
            '$sharedUnit is used by ${consumersOf(sharedUnit)}',
      ], isEmpty);
    });

    test('keeps each module independent from the other modules', () {
      expect(
        importsWhere((filePath, importedPath) {
          final moduleName = moduleNameOf(filePath);
          final importedModuleName = moduleNameOf(importedPath);

          return moduleName != null &&
              importedModuleName != null &&
              moduleName != importedModuleName &&
              moduleName != _debugModule &&
              importedModuleName != _debugModule;
        }),
        isEmpty,
      );
    });

    test('lets modules import only the routes and the config of the app', () {
      expect(
        importsWhere(
          (filePath, importedPath) =>
              moduleNameOf(filePath) != null &&
              isInApp(importedPath) &&
              !_importsAllowedFromModules.any(importedPath.startsWith),
        ),
        isEmpty,
      );
    });

    test('makes the module layers depend on the lower layers only', () {
      expect(
        importsWhere((filePath, importedPath) {
          final layer = moduleLayerOf(filePath);
          final importedLayer = moduleLayerOf(importedPath);

          return layer != null &&
              importedLayer != null &&
              moduleNameOf(filePath) == moduleNameOf(importedPath) &&
              !(_allowedImportsOfLayer[layer]?.contains(importedLayer) ??
                  false);
        }),
        isEmpty,
      );
    });

    test('keeps each view folder at ten files or less', () {
      final viewFolders = [
        for (final file in sourceFiles)
          if (isInView(file.path) || file.path.startsWith('shared/widgets/'))
            folderOf(file.path),
      ];

      expect([
        for (final folder in viewFolders.toSet())
          if (viewFolders.where((other) => other == folder).length >
              _maximumFilesInViewFolder)
            folder,
      ], isEmpty);
    });

    test('puts no widgets folder in a view', () {
      expect([
        for (final file in sourceFiles)
          if (isInView(file.path) && file.path.contains('/widgets/')) file.path,
      ], isEmpty);
    });

    test('keeps the domain and the infra free of user interface code', () {
      expect(
        importsWhere(
          (filePath, importedPath) =>
              switch (moduleLayerOf(filePath)) {
                .models || .usecases || .infra => true,
                .view || null => false,
              } &&
              (importedPath.startsWith('shared/widgets/') ||
                  importedPath.startsWith('l10n/')),
        ),
        isEmpty,
      );
    });
  });
}
