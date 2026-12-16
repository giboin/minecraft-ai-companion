import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_shape_adapter.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_editor_body.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/pattern_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

final _penDocument = IMap<String, Object?>(penDocumentJson);

PatternEntry _sharedPen() =>
    adaptPatternEntry({...penDocumentJson, 'owner': 'shared'}) ??
    (throw StateError('The pen of the fixtures does not read'));

void _stayOn(String _) {}

extension on WidgetTester {
  Future<PatternEntry> pumpBody(WindowConfigData variant) async {
    final entry = _sharedPen();
    await pumpApp(
      SingleChildScrollView(
        child: PatternEditorBody(
          entry: entry,
          saved: _penDocument,
          shapes: adaptStepShapes(stepSchemaJson),
          onStructureOpened: _stayOn,
        ),
      ),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
      ],
    );
    await pump(const Duration(seconds: 1));
    await pumpAndSettle();

    return entry;
  }

  Future<void> showJson() async {
    await tap(find.text(l10n.editorJson));
    await pumpAndSettle();
  }
}

void main() {
  group('PatternEditorBody', () {
    testAdaptiveWidgets('renders the JSON of the pattern', (
      tester,
      variant,
    ) async {
      await tester.pumpBody(variant);

      await tester.showJson();

      await tester.expectGolden<PatternEditorBody>(variant, suffix: 'json');
    });

    testAdaptiveWidgets('keeps a JSON typed as the draft', (
      tester,
      variant,
    ) async {
      final entry = await tester.pumpBody(variant);
      await tester.showJson();
      final changed = _penDocument.add('doc', 'A pen for the cows.');

      await tester.enterText(find.byType(TextField), documentText(changed));
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle();

      final draft = tester.container().read(
        patternDraftsProvider,
      )[entry.identity];
      expect(
        draft == null ? null : documentText(draft.document),
        equals(documentText(changed)),
      );
    });

    testAdaptiveWidgets('keeps the last draft while the JSON does not parse', (
      tester,
      variant,
    ) async {
      final entry = await tester.pumpBody(variant);
      await tester.showJson();

      await tester.enterText(find.byType(TextField), '{"name": "pen"');
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle();

      expect(
        tester.container().read(patternDraftsProvider)[entry.identity],
        isNull,
      );
      expect(find.text('{"name": "pen"'), findsOneWidget);
    });

    testAdaptiveWidgets('shows a change of the form in the JSON', (
      tester,
      variant,
    ) async {
      await tester.pumpBody(variant);

      await tester.enterText(
        find.widgetWithText(TextField, 'A fenced pen with a gate.'),
        'A pen for the cows.',
      );
      await tester.pump(const Duration(seconds: 1));
      await tester.showJson();

      expect(
        find.textContaining('"doc": "A pen for the cows."'),
        findsOneWidget,
      );
    });
  });
}
