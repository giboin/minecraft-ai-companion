import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/pattern_pages.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/pattern_save_bar.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/pattern_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

const _penDoc = 'A fenced pen with a gate.';
const _changedDoc = 'A pen for the cows.';

extension on WidgetTester {
  Future<PatternsMindServer> pumpChangedPen(WindowConfigData variant) async {
    final server = PatternsMindServer();
    await pumpApp(
      const PatternPages(agentName: null, agentNames: testAgentNames),
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await pumpAndSettle();
    await tap(find.text('pen').first);
    await pump(const Duration(seconds: 1));
    await pumpAndSettle();

    await enterText(find.widgetWithText(TextField, _penDoc), _changedDoc);
    await pump(const Duration(seconds: 1));
    await pumpAndSettle();
    server.emittedEvents.clear();

    return server;
  }

  Finder get saveButton =>
      find.widgetWithText(FilledButton, l10n.editorSaveNamed('pen'));
}

void main() {
  group('PatternSaveBar', () {
    testAdaptiveWidgets('shows a checked change, ready to save', (
      tester,
      variant,
    ) async {
      await tester.pumpChangedPen(variant);

      expect(find.byType(PatternSaveBar), findsOneWidget);
      expect(find.text(tester.l10n.editorUnsavedChecked), findsOneWidget);
      await tester.expectGolden<PatternPages>(variant, suffix: 'changed');
    });

    testAdaptiveWidgets('cancels the change', (tester, variant) async {
      final server = await tester.pumpChangedPen(variant);

      await tester.tap(find.text(tester.l10n.cancel));
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle();

      expect(find.text(tester.l10n.editorUnsavedChecked), findsNothing);
      expect(find.widgetWithText(TextField, _penDoc), findsOneWidget);
      expect(
        server.emittedEvents.where(
          (event) => event.firstOrNull == 'save-pattern',
        ),
        isEmpty,
      );
    });

    testAdaptiveWidgets('sends the change to save', (tester, variant) async {
      final server = await tester.pumpChangedPen(variant);

      await tester.tap(tester.saveButton);
      await tester.pumpAndSettle();

      final saves = server.emittedEvents
          .where((event) => event.firstOrNull == 'save-pattern')
          .toList();
      expect(saves, hasLength(1));
      expect(
        saves.firstOrNull?.elementAtOrNull(1),
        containsPair('doc', _changedDoc),
      );
      expect(saves.firstOrNull?.elementAtOrNull(2), isNull);
    });

    testAdaptiveWidgets('keeps the change refused by the server', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpChangedPen(variant);
      server.respond('save-pattern', const {
        'error': 'The pattern is not valid.',
        'problems': [
          {'path': '/doc', 'message': 'too short'},
        ],
      });

      await tester.tap(tester.saveButton);
      await tester.pumpAndSettle();

      expect(find.text(tester.l10n.editorProblems(1)), findsOneWidget);
      expect(find.text('too short'), findsOneWidget);
      expect(find.widgetWithText(TextField, _changedDoc), findsOneWidget);
    });

    testAdaptiveWidgets('forgets the refusal once the change goes on', (
      tester,
      variant,
    ) async {
      final server = await tester.pumpChangedPen(variant);
      server.respond('save-pattern', const {
        'error': 'The pattern is not valid.',
        'problems': [
          {'path': '/doc', 'message': 'too short'},
        ],
      });
      await tester.tap(tester.saveButton);
      await tester.pumpAndSettle();

      await tester.enterText(
        find.widgetWithText(TextField, _changedDoc),
        'A pen for the sheep.',
      );
      await tester.pump(const Duration(seconds: 1));
      await tester.pumpAndSettle();

      expect(find.text('too short'), findsNothing);
      expect(find.text(tester.l10n.editorUnsavedChecked), findsOneWidget);
    });
  });
}
