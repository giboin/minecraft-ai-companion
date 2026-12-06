import 'package:adaptive_test/adaptive_test.dart';
import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog_tab.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/local_model_fakes.dart';
import '../../../../helpers/mocks.dart';
import '../../../../helpers/model_sources_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

const _testKey = 'sk-test';
const _partialTest = {
  'result': 'partial',
  'reason': 'no_logprobs',
  'took': 1200,
};

class _DialogOpener extends StatelessWidget {
  const _DialogOpener({required this.tab});

  final ModelDialogTab tab;

  @override
  Widget build(BuildContext context) {
    return TextButton(
      onPressed: () => showModelDialog(context, tab),
      child: const Text('open'),
    );
  }
}

extension on WidgetTester {
  Future<void> pumpOpenDialog(
    WindowConfigData variant,
    ModelDialogTab tab,
    FakeMindServerService mindServer,
  ) async {
    await pumpApp(
      _DialogOpener(tab: tab),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(mindServer),
        modelFilesServiceProvider.overrideWithValue(
          FakeModelFilesService(models: testLocalModels),
        ),
      ],
    );
    await pumpAndSettle();
    await tap(find.text('open'));
    await pumpAndSettle();
  }
}

void main() {
  group('ModelDialog', () {
    testAdaptiveWidgets('renders the models of this computer', (
      tester,
      variant,
    ) async {
      await tester.pumpOpenDialog(
        variant,
        .local,
        buildModelDialogMindServer(),
      );

      await tester.expectGolden<ModelDialog>(variant, suffix: 'local');
    });

    testAdaptiveWidgets('renders a local server and its models', (
      tester,
      variant,
    ) async {
      await tester.pumpOpenDialog(
        variant,
        .server,
        buildModelDialogMindServer(),
      );

      await tester.expectGolden<ModelDialog>(variant, suffix: 'server');
    });

    testAdaptiveWidgets('renders an online service after a partial test', (
      tester,
      variant,
    ) async {
      await tester.pumpOpenDialog(
        variant,
        .service,
        buildModelDialogMindServer(
          responses: const IMapConst({'test-model': _partialTest}),
        ),
      );

      await tester.tap(find.text(tester.l10n.modelTest));
      await tester.pumpAndSettle();

      await tester.expectGolden<ModelDialog>(variant, suffix: 'service');
    });

    testAdaptiveWidgets('sends the service and the key after a test', (
      tester,
      variant,
    ) async {
      final mindServer = buildModelDialogMindServer(
        responses: const IMapConst({
          'test-model': _partialTest,
          'set-model': {'success': true, 'test': _partialTest},
        }),
      );
      await tester.pumpOpenDialog(variant, .service, mindServer);
      final apply = find.widgetWithText(FilledButton, tester.l10n.modelApply);

      expect(tester.widget<FilledButton>(apply).onPressed, isNull);

      await tester.enterText(
        find.widgetWithText(TextField, tester.l10n.modelServiceKey),
        _testKey,
      );
      await tester.tap(find.text(tester.l10n.modelTest));
      await tester.pumpAndSettle();
      await tester.tap(apply);
      await tester.pumpAndSettle();

      expect(
        mindServer.emittedEvents.lastWhereOrNull(
          (event) => event.firstOrNull == 'set-model',
        ),
        equals([
          'set-model',
          {'source': 'service', 'model': '', 'api': 'openai'},
          _testKey,
        ]),
      );
      expect(find.byType(ModelDialog), findsNothing);
    });
  });
}
