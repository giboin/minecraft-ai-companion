import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mindmine/app/navigation/routes.dart';
import 'package:mindmine/app/view/app.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/agents/infra/agents_providers.dart';
import 'package:mindmine/modules/bot_server/infra/bot_server_providers.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/shared/services/browser/browser_providers.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_providers.dart';
import 'package:mindmine/shared/services/local_storage/local_storage_service.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

import 'agent_fixtures.dart';
import 'bot_server_fakes.dart';
import 'local_model_fakes.dart';
import 'mocks.dart';

const _onePageRouterLocation = '/';

extension PumpApp on WidgetTester {
  Future<void> pumpApp(
    Widget widget, {
    WindowConfigData? windowConfig,
    LocalStorageService? localStorageService,
    List<Override> overrides = const [],
  }) {
    return _pumpInTestContext(
      MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: appTheme,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(body: widget),
      ),
      windowConfig: windowConfig,
      localStorageService: localStorageService,
      overrides: overrides,
    );
  }

  Future<void> pumpRouterApp(
    Widget page, {
    IList<RouteBase> stubRoutesOfOtherPages = const IListConst([]),
    WindowConfigData? windowConfig,
    LocalStorageService? localStorageService,
    List<Override> overrides = const [],
  }) {
    final router = GoRouter(
      initialLocation: _onePageRouterLocation,
      routes: [
        GoRoute(path: _onePageRouterLocation, builder: (_, _) => page),
        ...stubRoutesOfOtherPages,
      ],
    );
    addTearDown(router.dispose);

    return _pumpInTestContext(
      MaterialApp.router(
        debugShowCheckedModeBanner: false,
        routerConfig: router,
        theme: appTheme,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
      ),
      windowConfig: windowConfig,
      localStorageService: localStorageService,
      overrides: overrides,
    );
  }

  Future<void> pumpWholeApp({
    String initialLocation = Routes.initial,
    WindowConfigData? windowConfig,
    LocalStorageService? localStorageService,
    List<Override> overrides = const [],
  }) {
    return _pumpInTestContext(
      App(initialLocation: initialLocation),
      windowConfig: windowConfig,
      localStorageService: localStorageService,
      overrides: overrides,
    );
  }

  Future<void> _pumpInTestContext(
    Widget app, {
    required WindowConfigData? windowConfig,
    required LocalStorageService? localStorageService,
    required List<Override> overrides,
  }) {
    return pumpWidget(
      ProviderScope(
        overrides: _withDefaultOverrides(
          overrides,
          localStorageService: localStorageService,
        ),
        child: AdaptiveWrapper(
          windowConfig: windowConfig ?? desktop,
          tester: this,
          child: app,
        ),
      ),
    );
  }
}

List<Override> _withDefaultOverrides(
  List<Override> testOverrides, {
  LocalStorageService? localStorageService,
}) {
  final providersOverriddenByTest = {
    for (final testOverride in testOverrides) testOverride.origin,
  };
  final defaultOverrides = [
    localStorageServiceProvider.overrideWithValue(
      localStorageService ?? buildMockLocalStorageService(),
    ),
    mindServerServiceProvider.overrideWithValue(buildFakeMindServerService()),
    itemIconProvider.overrideWith((_, _) => testItemIcon),
    browserOpenerProvider.overrideWithValue((_) async => false),
    modelFilesServiceProvider.overrideWithValue(FakeModelFilesService()),
    modelServerServiceProvider.overrideWithValue(FakeModelServerService()),
    botServerServiceProvider.overrideWithValue(FakeBotServerService()),
  ];

  return [
    for (final defaultOverride in defaultOverrides)
      // ignore: mindmine_lints/avoid_comments, a workaround
      // Riverpod rejects two overrides of one provider: the test one wins.
      if (!providersOverriddenByTest.contains(defaultOverride.origin))
        defaultOverride,
    ...testOverrides,
  ];
}
