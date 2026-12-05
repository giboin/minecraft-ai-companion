import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/app/config/mind_server_config.dart';
import 'package:mindmine/app/view/app_starter.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';
import 'package:mindmine/modules/local_model/infra/model_server_executable.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_service.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:path/path.dart' as path;
import 'package:path_provider/path_provider.dart';

const _modelsFolderName = 'models';
const _modelServerProcessIdFileName = 'llama-server.pid';

void bootstrap() {
  runApp(const AppStarter(initializeApp: _initializeApp));
}

Future<ProviderContainer> _initializeApp() async {
  await LocalStorageService.instance.initialize();
  final dataDirectory = await getApplicationSupportDirectory();
  final client = http.Client();
  final modelServerService = ModelServerService(
    executable: bundledModelServerExecutable(),
    processIdFile: File(
      path.join(dataDirectory.path, _modelServerProcessIdFileName),
    ),
    port: modelServerPort,
    contextSize: modelContextSize,
    client: client,
  );
  return ProviderContainer(
    overrides: [
      mindServerUriProvider.overrideWithValue(defaultMindServerUri),
      modelFilesServiceProvider.overrideWithValue(
        ModelFilesService(
          directory: Directory(
            path.join(dataDirectory.path, _modelsFolderName),
          ),
          readOnlyDirectories: [
            ?lmStudioModelsDirectory(Platform.environment.lock),
          ].lock,
          client: client,
        ),
      ),
      modelServerServiceProvider.overrideWithValue(modelServerService),
    ],
  );
}
