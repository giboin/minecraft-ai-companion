import 'dart:async';
import 'dart:io';
import 'dart:isolate';

import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:http/http.dart' as http;
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_download.dart';
import 'package:mindmine/modules/local_model/infra/model_downloader.dart';
import 'package:path/path.dart' as path;

const _modelExtension = '.gguf';
const _visionProjectorPrefix = 'mmproj';
const _sandboxContainersPath = '/Library/Containers/';

String modelNameOfFile(String filePath) =>
    path.basenameWithoutExtension(filePath);

Directory? lmStudioModelsDirectory(IMap<String, String> environment) {
  final home = environment['HOME'] ?? environment['USERPROFILE'];
  if (home == null) return null;
  final containersStart = home.indexOf(_sandboxContainersPath);
  // ignore: mindmine_lints/avoid_comments, a workaround
  // The home of a macOS app in the sandbox is its container in the user home.
  final userHome = containersStart < 0
      ? home
      : home.substring(0, containersStart);

  return Directory(path.join(userHome, '.lmstudio', 'models'));
}

class ModelFilesService {
  const ModelFilesService({
    required this.directory,
    required this.readOnlyDirectories,
    required this._createClient,
  });

  final Directory directory;
  final IList<Directory> readOnlyDirectories;
  final http.Client Function() _createClient;

  Future<IList<LocalModel>> readModels() async {
    final modelsOfDirectories = await Future.wait(
      [directory, ...readOnlyDirectories].map(_readModelsOf),
    );
    final models = modelsOfDirectories
        .expand((directoryModels) => directoryModels)
        .toList();
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The last entry of a name wins in a map: the app folder goes last.
    final modelOfName = {
      for (final model in models.reversed) model.name: model,
    };

    return modelOfName.values
        .sortedBy((model) => model.name.toLowerCase())
        .lock;
  }

  Future<LocalModel> importModel(String sourcePath) async {
    final modelPath = path.join(directory.path, path.basename(sourcePath));
    if (path.equals(sourcePath, modelPath)) return _modelOf(File(modelPath));
    await directory.create(recursive: true);
    final partialFile = await File(sourcePath)
        .copy('$modelPath$partialFileExtension');

    return _modelOf(await partialFile.rename(modelPath));
  }

  Stream<ModelDownload> download(Uri uri, {required String fileName}) async* {
    await directory.create(recursive: true);
    final progressPort = ReceivePort();
    // ignore: mindmine_lints/avoid_comments, a workaround
    // On the main isolate of Linux, a download read 2 MB/s: it runs in its
    // own isolate and sends only the progress.
    final downloaded = downloadInIsolate(
      _createClient,
      progressPort.sendPort,
      uri,
      path.join(directory.path, fileName),
    );
    // ignore: mindmine_lints/avoid_comments, a workaround
    // An isolate that dies sends no end message: its error closes the port,
    // and the await below throws it.
    unawaited(_closeOnError(downloaded, progressPort));
    try {
      await for (final message in progressPort) {
        if (message == downloadEndMessage) break;
        if (message is ModelDownload) yield message;
      }
      await downloaded;
    } finally {
      progressPort.close();
    }
  }

  Future<IList<LocalModel>> _readModelsOf(Directory modelsDirectory) async {
    try {
      final entities = await modelsDirectory.list(recursive: true).toList();

      return entities.whereType<File>().where(_isModel).map(_modelOf).toIList();
    } on FileSystemException {
      return const IList.empty();
    }
  }

  bool _isModel(File file) =>
      path.extension(file.path) == _modelExtension &&
      !path.basename(file.path).startsWith(_visionProjectorPrefix);

  LocalModel _modelOf(File file) => LocalModel(
    name: modelNameOfFile(file.path),
    path: file.path,
    bytes: _bytesOf(file),
  );

  int? _bytesOf(File file) {
    try {
      return file.lengthSync();
    } on FileSystemException {
      return null;
    }
  }
}

Future<void> _closeOnError(Future<void> downloaded, ReceivePort port) async {
  try {
    await downloaded;
  } on Object {
    port.close();
  }
}
