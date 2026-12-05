import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/app/config/mind_server_config.dart';
import 'package:mindmine/app/view/app_starter.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_service.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

void bootstrap() {
  runApp(const AppStarter(initializeApp: _initializeApp));
}

Future<ProviderContainer> _initializeApp() async {
  await LocalStorageService.instance.initialize();

  return ProviderContainer(
    overrides: [mindServerUriProvider.overrideWithValue(defaultMindServerUri)],
  );
}
