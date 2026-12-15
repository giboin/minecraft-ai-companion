import 'dart:io';

import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';
import 'package:mindmine/modules/local_model/infra/model_downloader.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';
import 'package:path/path.dart' as path;

final _uri = Uri.parse('https://models.test/andy.gguf');

Directory _createTemporaryDirectory() {
  final directory = Directory.systemTemp.createTempSync('mindmine_models');
  addTearDown(() => directory.deleteSync(recursive: true));

  return directory;
}

File _writeFile(Directory directory, String name, String content) =>
    File(path.join(directory.path, name))
      ..createSync(recursive: true)
      ..writeAsStringSync(content);

ModelFilesService _buildService(
  Directory directory, {
  Directory? readOnlyDirectory,
  http.Client? client,
}) => ModelFilesService(
  directory: directory,
  readOnlyDirectories: [?readOnlyDirectory].lock,
  createClient: () => client ?? MockClient((_) async => http.Response('', 404)),
);

void main() {
  group('lmStudioModelsDirectory', () {
    test('gives the folder of LM Studio in the home of the user', () {
      final directory = lmStudioModelsDirectory(
        const IMapConst({'HOME': '/Users/steve'}),
      );

      expect(directory?.path, equals('/Users/steve/.lmstudio/models'));
    });

    test('leaves the container of a macOS app in the sandbox', () {
      final directory = lmStudioModelsDirectory(
        const IMapConst({
          'HOME': '/Users/steve/Library/Containers/com.test.app/Data',
        }),
      );

      expect(directory?.path, equals('/Users/steve/.lmstudio/models'));
    });

    test('gives nothing with no home', () {
      expect(lmStudioModelsDirectory(const IMap.empty()), isNull);
    });
  });

  group('ModelFilesService.readModels', () {
    test('lists the models of the app and of the other folders', () async {
      final directory = _createTemporaryDirectory();
      final lmStudioDirectory = _createTemporaryDirectory();
      _writeFile(directory, 'zeta.gguf', 'app');
      _writeFile(directory, 'notes.txt', 'app');
      _writeFile(lmStudioDirectory, 'publisher/repo/Alpha.gguf', 'lm studio');
      _writeFile(lmStudioDirectory, 'publisher/repo/mmproj-BF16.gguf', 'eyes');

      final models = await _buildService(
        directory,
        readOnlyDirectory: lmStudioDirectory,
      ).readModels();

      expect(models.map((model) => model.name), equals(['Alpha', 'zeta']));
    });

    test('keeps the model of the app when two models share a name', () async {
      final directory = _createTemporaryDirectory();
      final lmStudioDirectory = _createTemporaryDirectory();
      final appFile = _writeFile(directory, 'andy.gguf', 'app');
      _writeFile(lmStudioDirectory, 'andy.gguf', 'lm studio');

      final models = await _buildService(
        directory,
        readOnlyDirectory: lmStudioDirectory,
      ).readModels();

      expect(models.map((model) => model.path), equals([appFile.path]));
    });

    test('lists no model when the folders do not exist', () async {
      final missingDirectory = Directory(
        path.join(_createTemporaryDirectory().path, 'missing'),
      );

      final models = await _buildService(
        missingDirectory,
        readOnlyDirectory: missingDirectory,
      ).readModels();

      expect(models, isEmpty);
    });
  });

  group('ModelFilesService.importModel', () {
    test('copies the file in the folder of the app', () async {
      final directory = _createTemporaryDirectory();
      final source = _writeFile(_createTemporaryDirectory(), 'gemma.gguf', 'x');

      final model = await _buildService(directory).importModel(source.path);

      expect(model.name, equals('gemma'));
      expect(File(model.path).readAsStringSync(), equals('x'));
      expect(path.dirname(model.path), equals(directory.path));
      expect(directory.listSync(), hasLength(1));
    });

    test('keeps a file that is already in the folder of the app', () async {
      final directory = _createTemporaryDirectory();
      final source = _writeFile(directory, 'gemma.gguf', 'content');

      final model = await _buildService(directory).importModel(source.path);

      expect(File(model.path).readAsStringSync(), equals('content'));
    });
  });

  group('ModelFilesService.download', () {
    test('writes the model and tells the progress', () async {
      final directory = _createTemporaryDirectory();
      final client = MockClient((_) async => http.Response('model', 200));

      final downloads = await _buildService(
        directory,
        client: client,
      ).download(_uri, fileName: 'andy.gguf').toList();

      expect(
        downloads,
        equals(const [
          ModelDownload(receivedBytes: 0, totalBytes: 5),
          ModelDownload(receivedBytes: 5, totalBytes: 5),
        ]),
      );
      expect(_readFile(directory, 'andy.gguf'), equals('model'));
      expect(directory.listSync(), hasLength(1));
    });

    test('continues a partial download', () async {
      final directory = _createTemporaryDirectory();
      _writeFile(directory, 'andy.gguf.part', 'mo');
      final client = MockClient(
        (request) async => request.headers['range'] == 'bytes=2-'
            ? http.Response('del', 206)
            : http.Response('other', 200),
      );

      final downloads = await _buildService(
        directory,
        client: client,
      ).download(_uri, fileName: 'andy.gguf').toList();

      expect(downloads.lastOrNull?.receivedBytes, equals(5));
      expect(downloads.lastOrNull?.totalBytes, equals(5));
      expect(_readFile(directory, 'andy.gguf'), equals('model'));
    });

    test('starts again when the server does not continue', () async {
      final directory = _createTemporaryDirectory();
      _writeFile(directory, 'andy.gguf.part', 'old');
      final client = MockClient((_) async => http.Response('model', 200));

      await _buildService(
        directory,
        client: client,
      ).download(_uri, fileName: 'andy.gguf').drain<void>();

      expect(_readFile(directory, 'andy.gguf'), equals('model'));
    });

    test('keeps a partial file that is complete', () async {
      final directory = _createTemporaryDirectory();
      _writeFile(directory, 'andy.gguf.part', 'model');
      final client = MockClient(
        (_) async => http.Response(
          '',
          416,
          headers: const {'content-range': 'bytes */5'},
        ),
      );

      await _buildService(
        directory,
        client: client,
      ).download(_uri, fileName: 'andy.gguf').drain<void>();

      expect(_readFile(directory, 'andy.gguf'), equals('model'));
    });

    test('fails and deletes a partial file that the server refuses', () async {
      final directory = _createTemporaryDirectory();
      _writeFile(directory, 'andy.gguf.part', 'mo');
      final client = MockClient((_) async => http.Response('', 404));

      await expectLater(
        _buildService(
          directory,
          client: client,
        ).download(_uri, fileName: 'andy.gguf').drain<void>(),
        throwsA(isA<ModelDownloadException>()),
      );
      expect(directory.listSync(), isEmpty);
    });
  });
}

String _readFile(Directory directory, String name) =>
    File(path.join(directory.path, name)).readAsStringSync();
