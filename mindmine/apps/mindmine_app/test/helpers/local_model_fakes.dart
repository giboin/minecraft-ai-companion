import 'dart:async';
import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';

const testLocalModel = LocalModel(
  name: 'andy-4.2.q4_k_m',
  path: '/models/andy-4.2.q4_k_m.gguf',
);

class FakeModelFilesService implements ModelFilesService {
  FakeModelFilesService({this.models = const IListConst([testLocalModel])});

  IList<LocalModel> models;

  @override
  final Directory directory = Directory('/models');

  @override
  final IList<Directory> readOnlyDirectories = const IList.empty();

  @override
  Future<IList<LocalModel>> readModels() async => models;

  @override
  Future<LocalModel> importModel(String sourcePath) async {
    final model = LocalModel(name: sourcePath, path: sourcePath);
    models = models.add(model);

    return model;
  }

  @override
  Stream<ModelDownload> download(Uri uri, {required String fileName}) async* {
    models = models.add(LocalModel(name: fileName, path: fileName));
  }
}

class FakeModelServerService implements ModelServerService {
  final startedModelPaths = <String>[];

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
  Future<void> start(String modelPath) async =>
      startedModelPaths.add(modelPath);

  @override
  Future<void> waitForExit() => _exit.future;

  @override
  Future<void> stop() async {}
}
