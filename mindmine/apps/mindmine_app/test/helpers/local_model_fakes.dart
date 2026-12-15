import 'dart:async';
import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_providers.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_service.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:path/path.dart' as path;

import 'mocks.dart';
import 'model_sources_fixtures.dart';

const testLocalModel = LocalModel(
  name: 'andy-4.2.q4_k_m',
  path: '/models/andy-4.2.q4_k_m.gguf',
);

const testOtherLocalModel = LocalModel(
  name: 'gemma-4-12B-it-QAT-Q4_0',
  path: '/models/gemma-4-12B-it-QAT-Q4_0.gguf',
);

const testLocalModels = IListConst([testLocalModel, testOtherLocalModel]);

const testServerFailure =
    "couldn't bind HTTP server socket, hostname: 127.0.0.1, port: 1234";

class FakeModelFilesService implements ModelFilesService {
  FakeModelFilesService({
    this.models = const IListConst([testLocalModel]),
    this.downloadFailure,
  });

  final Exception? downloadFailure;

  IList<LocalModel> models;

  @override
  final Directory directory = Directory('/models');

  @override
  final IList<Directory> readOnlyDirectories = const IList.empty();

  @override
  Future<IList<LocalModel>> readModels() async => models;

  @override
  Future<LocalModel> importModel(String sourcePath) async =>
      _add(path.basename(sourcePath));

  @override
  Stream<ModelDownload> download(Uri uri, {required String fileName}) async* {
    yield const ModelDownload(receivedBytes: 0, totalBytes: 2);
    final failure = downloadFailure;
    if (failure != null) throw failure;
    _add(fileName);
    yield const ModelDownload(receivedBytes: 2, totalBytes: 2);
  }

  LocalModel _add(String fileName) {
    final model = LocalModel(
      name: modelNameOfFile(fileName),
      path: path.join(directory.path, fileName),
    );
    models = models.add(model);

    return model;
  }
}

class FakeModelServerService implements ModelServerService {
  FakeModelServerService({this.startFailure});

  final ModelServerException? startFailure;
  final startedModelPaths = <String>[];
  int stopCount = 0;

  @override
  final File executable = File('/llama/llama-server');

  @override
  final File processIdFile = File('/llama-server.pid');

  @override
  final int port = 1234;

  @override
  final int contextSize = 8192;

  final _exit = Completer<void>();

  @override
  Future<void> start(String modelPath) async {
    startedModelPaths.add(modelPath);
    final failure = startFailure;
    if (failure != null) throw failure;
  }

  void exit(String lastLogLine) =>
      _exit.completeError(ModelServerException(lastLogLine));

  @override
  Future<void> waitForExit() => _exit.future;

  @override
  Future<void> stop() async => stopCount++;
}

Map<String, Object?> appModelAnswer(String modelName) => {
  'choice': {'source': 'app', 'model': modelName},
  'decider': true,
  'has_key': false,
};

FakeMindServerService buildModelMindServer({String modelName = 'andy-4.2'}) =>
    FakeMindServerService(
      texts: const IMapConst({'/model_sources.json': modelSourcesText}),
      responses: {'get-model': appModelAnswer(modelName)}.lock,
    );

ProviderContainer buildLocalModelContainer({
  IList<LocalModel> models = const IListConst([testLocalModel]),
  Exception? downloadFailure,
  FakeModelServerService? modelServerService,
  FakeMindServerService? mindServerService,
  LocalStorageService? localStorageService,
  List<Override> overrides = const [],
}) {
  final container = ProviderContainer(
    overrides: [
      modelFilesServiceProvider.overrideWithValue(
        FakeModelFilesService(models: models, downloadFailure: downloadFailure),
      ),
      modelServerServiceProvider.overrideWithValue(
        modelServerService ?? FakeModelServerService(),
      ),
      localStorageServiceProvider.overrideWithValue(
        localStorageService ?? buildMockLocalStorageService(),
      ),
      mindServerServiceProvider.overrideWithValue(
        mindServerService ?? buildModelMindServer(),
      ),
      ...overrides,
    ],
  );
  addTearDown(container.dispose);

  return container;
}
