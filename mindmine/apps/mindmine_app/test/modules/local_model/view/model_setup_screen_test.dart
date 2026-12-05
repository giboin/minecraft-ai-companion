import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/agents_screen.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/infra/model_files_service.dart';
import 'package:mindmine/modules/local_model/view/model_setup_screen.dart';

import '../../../helpers/local_model_fakes.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<void> pumpAppWithNoModel(
    WindowConfigData variant, {
    Exception? downloadFailure,
  }) async {
    await pumpWholeApp(
      windowConfig: variant,
      overrides: [
        modelFilesServiceProvider.overrideWithValue(
          FakeModelFilesService(
            models: const IList.empty(),
            downloadFailure: downloadFailure,
          ),
        ),
      ],
    );
    await pumpAndSettle();
  }
}

void main() {
  group('ModelSetupScreen', () {
    testAdaptiveWidgets('renders when the app has no model', (
      tester,
      variant,
    ) async {
      await tester.pumpAppWithNoModel(variant);

      await tester.expectGolden<ModelSetupScreen>(variant, suffix: 'no_model');
    });

    testAdaptiveWidgets('renders a download that failed', (
      tester,
      variant,
    ) async {
      await tester.pumpAppWithNoModel(
        variant,
        downloadFailure: const ModelDownloadException(503),
      );

      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();

      await tester.expectGolden<ModelSetupScreen>(
        variant,
        suffix: 'download_failed',
      );
    });

    testAdaptiveWidgets('opens the agents after the download', (
      tester,
      variant,
    ) async {
      await tester.pumpAppWithNoModel(variant);

      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();

      expect(find.byType(AgentsScreen), findsOneWidget);
      expect(
        find.textContaining(
          tester.l10n.modelReady(testLocalModel.name),
          findRichText: true,
        ),
        findsOneWidget,
      );
    });
  });
}
