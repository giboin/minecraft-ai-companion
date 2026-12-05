import 'dart:io';

const _packageImportPrefix = 'package:mindmine/';
final _packageImportPattern = RegExp(
  "^import '${RegExp.escape(_packageImportPrefix)}([^']+)';",
  multiLine: true,
);

class SourceFile {
  const SourceFile({required this.path, required this.importedPaths});

  final String path;
  final List<String> importedPaths;
}

List<SourceFile> readHandWrittenSourceFiles() => [
  for (final file in Directory('lib').listSync(recursive: true))
    if (file is File && _isHandWrittenDartFile(file.path))
      SourceFile(
        path: _pathInsideLib(file.path),
        importedPaths: [
          for (final match in _packageImportPattern.allMatches(
            file.readAsStringSync(),
          ))
            ?match.group(1),
        ],
      ),
];

bool _isHandWrittenDartFile(String path) =>
    path.endsWith('.dart') &&
    !path.endsWith('.g.dart') &&
    !path.contains('l10n/gen/');

String _pathInsideLib(String path) => path.substring('lib/'.length);

String? moduleNameOf(String path) => switch (path.split('/')) {
  ['modules', final moduleName, ...] => moduleName,
  _ => null,
};

enum ModuleLayer { view, usecases, infra, models }

ModuleLayer? moduleLayerOf(String path) => switch (path.split('/')) {
  ['modules', _, 'view', _, ...] => .view,
  ['modules', _, 'infra', _, ...] => .infra,
  ['modules', _, 'domain', 'usecases', _, ...] => .usecases,
  ['modules', _, 'domain', _, _, ...] => .models,
  _ => null,
};

bool isInApp(String path) =>
    path.startsWith('app/') || path == 'bootstrap.dart' || path == 'main.dart';

bool isInShared(String path) => path.startsWith('shared/');

bool isInView(String path) =>
    moduleLayerOf(path) == .view || path.startsWith('app/view/');

String folderOf(String path) => path.substring(0, path.lastIndexOf('/'));

String sharedUnitOf(String path) => path.split('/').take(3).join('/');
