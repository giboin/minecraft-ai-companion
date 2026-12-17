import 'dart:io';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;
import 'package:marionette_flutter/marionette_flutter.dart';
import 'package:mindmine/app/config/local_model_config.dart';
import 'package:mindmine/app/config/mind_server_config.dart';
import 'package:mindmine/app/debug/background_frames.dart';
import 'package:mindmine/app/view/app_starter.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_files.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_providers.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_service.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';
import 'package:mindmine/modules/local_model/infra/model_server_executable.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';
import 'package:mindmine/shared/services/helper_process/helper_process_service.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_service.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:path/path.dart' as path;
import 'package:path_provider/path_provider.dart';

const _modelsFolderName = 'models';
const _botDataFolderName = 'bot';
const _modelServerProcessIdFileName = 'llama-server.pid';

Future<int> _findFreePort() async {
  final socket = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
  final port = socket.port;
  await socket.close();

  return port;
}

void bootstrap() {
  if (kDebugMode) MarionetteBinding.ensureInitialized();
  keepDrawingInBackground();
  runApp(const AppStarter(initializeApp: _initializeApp));
}

Future<ProviderContainer> _initializeApp() async {
  await LocalStorageService.instance.initialize();
  final dataDirectory = await getApplicationSupportDirectory();
  final client = http.Client();
  const processes = HelperProcessService();
  final botServerPort = mindServerPort == freeMindServerPort
      ? await _findFreePort()
      : mindServerPort;
  final modelServerService = ModelServerService(
    executable: bundledModelServerExecutable(),
    processIdFile: File(
      path.join(dataDirectory.path, _modelServerProcessIdFileName),
    ),
    port: modelServerPort,
    contextSize: modelContextSize,
    client: client,
    processes: processes,
  );

  return ProviderContainer(
    overrides: [
      mindServerUriProvider.overrideWithValue(
        Uri(scheme: 'http', host: mindServerHost, port: botServerPort),
      ),
      botServerServiceProvider.overrideWithValue(
        BotServerService(
          node: bundledNodeExecutable(),
          botDirectory: bundledBotDirectory(),
          dataDirectory: Directory(
            path.join(dataDirectory.path, _botDataFolderName),
          ),
          port: botServerPort,
          processes: processes,
        ),
      ),
      modelFilesServiceProvider.overrideWithValue(
        ModelFilesService(
          directory: Directory(
            path.join(dataDirectory.path, _modelsFolderName),
          ),
          readOnlyDirectories: [
            ?lmStudioModelsDirectory(Platform.environment.lock),
          ].lock,
          createClient: http.Client.new,
        ),
      ),
      modelServerServiceProvider.overrideWithValue(modelServerService),
    ],
  );
}
