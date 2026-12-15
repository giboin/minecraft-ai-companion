import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/local_model/infra/local_model_providers.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/download_model_dialog.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/download_model_tile.dart';
import 'package:mindmine/modules/local_model/view/model_dialog/model_dialog.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/local_model_fakes.dart';
import '../../../../helpers/model_sources_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

const _gemmaLabel = 'Gemma 4 12B';

extension on WidgetTester {
  Future<FakeModelFilesService> pumpLocalTab(WindowConfigData variant) async {
    final files = FakeModelFilesService();
    await pumpApp(
      const ModelDialog(initialTab: .local),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(
          buildModelDialogMindServer(),
        ),
        modelFilesServiceProvider.overrideWithValue(files),
      ],
    );
    await pumpAndSettle();

    return files;
  }

  Future<void> tapGemma() async {
    await tap(find.widgetWithText(DownloadModelTile, _gemmaLabel));
    await pumpAndSettle();
  }
}

void main() {
  group('DownloadModelTile', () {
    testAdaptiveWidgets('renders the confirmation of a download', (
      tester,
      variant,
    ) async {
      await tester.pumpLocalTab(variant);

      await tester.tapGemma();

      await tester.expectGolden<DownloadModelDialog>(variant);
    });

    testAdaptiveWidgets('downloads the model and selects it after a yes', (
      tester,
      variant,
    ) async {
      final files = await tester.pumpLocalTab(variant);

      await tester.tapGemma();
      await tester.tap(find.text(tester.l10n.modelDownloadConfirm));
      await tester.pumpAndSettle();

      expect(files.models, contains(testOtherLocalModel));
      expect(find.byType(DownloadModelTile), findsNothing);
      expect(
        tester
            .widget<RadioListTile<String>>(
              find.widgetWithText(RadioListTile<String>, _gemmaLabel),
            )
            .selected,
        isTrue,
      );
    });

    testAdaptiveWidgets('downloads nothing after a no', (
      tester,
      variant,
    ) async {
      final files = await tester.pumpLocalTab(variant);

      await tester.tapGemma();
      await tester.tap(
        find.descendant(
          of: find.byType(DownloadModelDialog),
          matching: find.text(tester.l10n.cancel),
        ),
      );
      await tester.pumpAndSettle();

      expect(files.models, isNot(contains(testOtherLocalModel)));
      expect(find.byType(DownloadModelTile), findsOneWidget);
    });
  });
}
