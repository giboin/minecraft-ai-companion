import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';
import 'package:mindmine/modules/local_model/domain/models/model_test.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/mutations/model_mutations.dart';

import '../../../../helpers/local_model_fakes.dart';

const _gemma = LocalModel(name: 'gemma', path: '/models/gemma.gguf');
const _serviceChoice = ServiceModelChoice(api: 'openai', modelName: 'gpt-5');

void main() {
  group('runDownloadModel', () {
    test('adds the recommended model and selects it', () async {
      final container = buildLocalModelContainer(models: const [_gemma].lock);
      container.listen(selectedModelProvider, (_, _) {});
      final file = (await container.read(modelSourcesProvider.future))
          .knownModels
          .firstOrNull
          ?.file;
      if (file == null) fail('The sources have no file to download.');

      final isDownloaded = await runDownloadModel(container, file);

      expect(isDownloaded, isTrue);
      expect(container.read(modelDownloadProgressProvider), isNull);
      expect(
        await container.read(selectedModelProvider.future),
        equals(testLocalModel),
      );
      expect(container.read(modelDownloadProgressProvider), isNull);
    });
  });

  group('runDownloadModel failure', () {
    test('tells that the download failed and adds no model', () async {
      final container = buildLocalModelContainer(
        models: const IList.empty(),
        downloadFailure: const HttpException('reset'),
      );
      container.listen(localModelsProvider, (_, _) {});
      final file = (await container.read(modelSourcesProvider.future))
          .knownModels
          .firstOrNull
          ?.file;
      if (file == null) fail('The sources have no file to download.');

      final isDownloaded = await runDownloadModel(container, file);

      expect(isDownloaded, isFalse);
      expect(container.read(modelDownloadProgressProvider), isNull);
      expect(await container.read(localModelsProvider.future), isEmpty);
    });
  });

  group('runImportModel', () {
    test('adds the file that the player selects to the models', () async {
      final container = buildLocalModelContainer(
        overrides: [
          modelFilePickerProvider.overrideWithValue(
            () async => '/downloads/gemma.gguf',
          ),
        ],
      );
      container.listen(localModelsProvider, (_, _) {});

      await runImportModel(container);

      expect(
        await container.read(localModelsProvider.future),
        contains(_gemma),
      );
    });

    test('changes nothing when the player selects no file', () async {
      final container = buildLocalModelContainer(
        overrides: [
          modelFilePickerProvider.overrideWithValue(() async => null),
        ],
      );
      container.listen(selectedModelProvider, (_, _) {});

      await runImportModel(container);

      expect(
        await container.read(localModelsProvider.future),
        equals(const [testLocalModel].lock),
      );
    });
  });

  group('runRestartModelServer', () {
    test('starts the server again', () async {
      final server = FakeModelServerService();
      final container = buildLocalModelContainer(modelServerService: server);
      container.listen(modelServerProvider, (_, _) {});
      await pumpEventQueue();

      await runRestartModelServer(container);
      await pumpEventQueue();

      expect(
        server.startedModelPaths,
        equals([testLocalModel.path, testLocalModel.path]),
      );
    });
  });

  group('runStopModelServer', () {
    test('stops the server', () async {
      final server = FakeModelServerService();

      await runStopModelServer(
        buildLocalModelContainer(modelServerService: server),
      );

      expect(server.stopCount, equals(1));
    });
  });

  group('runTestModel', () {
    test('sends the choice and the key, and reads the test', () async {
      final mindServer = buildModelMindServer()
        ..respond('test-model', {'result': 'partial', 'reason': 'no_logprobs'});
      final container = buildLocalModelContainer(mindServerService: mindServer);

      final test = await runTestModel(container, _serviceChoice, key: 'sk-1');

      expect(test.result, equals(ModelTestResult.partial));
      expect(
        mindServer.emittedEvents.lastOrNull,
        equals([
          'test-model',
          {'source': 'service', 'model': 'gpt-5', 'api': 'openai'},
          'sk-1',
        ]),
      );
    });

    test('gives an unreachable model when the MindServer is offline', () async {
      final mindServer = buildModelMindServer()
        ..changeConnection(isConnected: false);
      final container = buildLocalModelContainer(mindServerService: mindServer);

      final test = await runTestModel(container, _serviceChoice, key: null);

      expect(test.failure, equals(ModelTestFailure.unreachable));
    });
  });

  group('runSelectModel', () {
    test('reads the choice again when the bot keeps it', () async {
      final mindServer = buildModelMindServer()
        ..respond('set-model', {'success': true});
      final container = buildLocalModelContainer(mindServerService: mindServer);
      container.listen(savedBotsModelProvider, (_, _) {});
      await container.read(savedBotsModelProvider.future);
      mindServer.respond('get-model', appModelAnswer('gemma'));

      await runSelectModel(
        container,
        const AppModelChoice(modelName: 'gemma'),
        key: null,
      );

      expect(
        (await container.read(savedBotsModelProvider.future)).choice,
        equals(const AppModelChoice(modelName: 'gemma')),
      );
    });

    test('keeps the old choice when the bot refuses the new one', () async {
      final mindServer = buildModelMindServer()
        ..respond('set-model', {
          'success': false,
          'test': {'result': 'failed', 'reason': 'format'},
        });
      final container = buildLocalModelContainer(mindServerService: mindServer);
      container.listen(savedBotsModelProvider, (_, _) {});
      final savedModel = await container.read(savedBotsModelProvider.future);
      mindServer.respond('get-model', appModelAnswer('gemma'));

      final test = await runSelectModel(container, _serviceChoice, key: null);

      expect(test.failure, equals(ModelTestFailure.format));
      expect(
        await container.read(savedBotsModelProvider.future),
        equals(savedModel),
      );
    });
  });
}
