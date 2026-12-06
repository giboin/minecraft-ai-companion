import 'package:adaptive_test/adaptive_test.dart';
import 'package:collection/collection.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_server_service.dart';
import 'package:mindmine/modules/local_model/view/model_status_bar.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../helpers/agent_fixtures.dart';
import '../../../helpers/local_model_fakes.dart';
import '../../../helpers/mocks.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<void> pumpAppWithModels(
    WindowConfigData variant,
    FakeModelServerService server, {
    FakeMindServerService? mindServer,
  }) async {
    await pumpWholeApp(
      windowConfig: variant,
      overrides: [
        modelFilesServiceProvider.overrideWithValue(
          FakeModelFilesService(models: testLocalModels),
        ),
        modelServerServiceProvider.overrideWithValue(server),
        if (mindServer != null)
          mindServerServiceProvider.overrideWithValue(mindServer),
      ],
    );
    await pumpAndSettle();
  }
}

void main() {
  group('ModelStatusBar', () {
    testAdaptiveWidgets('renders a server that failed with two models', (
      tester,
      variant,
    ) async {
      await tester.pumpAppWithModels(
        variant,
        FakeModelServerService(
          startFailure: const ModelServerException(testServerFailure),
        ),
      );

      await tester.expectGolden<ModelStatusBar>(variant, suffix: 'failed');
    });

    testAdaptiveWidgets('renders a port that another program uses', (
      tester,
      variant,
    ) async {
      await tester.pumpAppWithModels(
        variant,
        FakeModelServerService(
          startFailure: const ModelServerPortBusyException(1234),
        ),
      );

      await tester.expectGolden<ModelStatusBar>(variant, suffix: 'port_busy');
    });

    testAdaptiveWidgets('starts a server that failed again', (
      tester,
      variant,
    ) async {
      final server = FakeModelServerService(
        startFailure: const ModelServerException(testServerFailure),
      );
      await tester.pumpAppWithModels(variant, server);

      await tester.tap(find.text(tester.l10n.modelRestart));
      await tester.pumpAndSettle();

      expect(
        server.startedModelPaths,
        equals([testLocalModel.path, testLocalModel.path]),
      );
    });

    testAdaptiveWidgets('starts the server with the model of the list', (
      tester,
      variant,
    ) async {
      final server = FakeModelServerService();
      final mindServer = buildFakeMindServerService();
      mindServer
        ..respond('get-model', appModelAnswer(testLocalModel.name))
        ..respond('set-model', {'success': true});
      await tester.pumpAppWithModels(variant, server, mindServer: mindServer);

      await tester.tap(find.text(tester.l10n.modelChange));
      await tester.pumpAndSettle();
      await tester.tap(find.text(testOtherLocalModel.name));
      mindServer.respond('get-model', appModelAnswer(testOtherLocalModel.name));
      await tester.tap(find.text(tester.l10n.modelApply));
      await tester.pumpAndSettle();

      expect(
        server.startedModelPaths.lastOrNull,
        equals(testOtherLocalModel.path),
      );
      expect(
        find.textContaining(
          tester.l10n.modelReady(testOtherLocalModel.name),
          findRichText: true,
        ),
        findsOneWidget,
      );
    });
  });
}
