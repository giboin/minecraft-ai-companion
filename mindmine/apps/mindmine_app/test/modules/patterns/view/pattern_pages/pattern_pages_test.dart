import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/view/agent_patterns/agent_pattern_table.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_detail.dart';
import 'package:mindmine/modules/patterns/view/pattern_list/pattern_list.dart';
import 'package:mindmine/modules/patterns/view/pattern_pages/pattern_pages.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/pattern_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

extension on WidgetTester {
  Future<void> pumpPatternPages(
    WindowConfigData variant, {
    String? agentName,
  }) async {
    await pumpApp(
      PatternPages(agentName: agentName, agentNames: testAgentNames),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
      ],
    );
    await pumpAndSettle();
  }

  Future<void> settleTimers() async {
    await pump(const Duration(seconds: 1));
    await pumpAndSettle();
  }

  Future<void> openPen() async {
    await tap(find.text('pen').first);
    await settleTimers();
  }

  Future<void> openPenStructure() async {
    await openPen();
    await ensureVisible(find.bySemanticsLabel(l10n.structureEditLabel('pen')));
    await tap(find.bySemanticsLabel(l10n.structureEditLabel('pen')));
    await settleTimers();
  }
}

void main() {
  group('PatternPages', () {
    testAdaptiveWidgets('opens a pattern and comes back to the list', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternPages(variant);

      await tester.openPen();
      expect(find.byType(PatternDetail), findsOneWidget);
      expect(find.byType(PatternList), findsNothing);

      await tester.tap(find.text(tester.l10n.patternsTitle));
      await tester.settleTimers();
      expect(find.byType(PatternDetail), findsNothing);
      expect(find.byType(PatternList), findsOneWidget);
    });

    testAdaptiveWidgets('renders the page of a pattern', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternPages(variant);
      await tester.openPen();

      await tester.expectGolden<PatternPages>(variant, suffix: 'pattern');
    });

    testAdaptiveWidgets('comes back from a structure with the back button', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternPages(variant);
      await tester.openPenStructure();
      expect(find.byType(StructureEditor), findsOneWidget);

      await tester.tap(find.widgetWithText(TextButton, 'pen'));
      await tester.settleTimers();

      expect(find.byType(StructureEditor), findsNothing);
      expect(find.byType(PatternDetail), findsOneWidget);
    });

    testAdaptiveWidgets('comes back from a structure with Escape', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternPages(variant);
      await tester.openPenStructure();

      await tester.sendKeyEvent(.escape);
      await tester.settleTimers();

      expect(find.byType(StructureEditor), findsNothing);
      expect(find.byType(PatternDetail), findsOneWidget);
    });

    testAdaptiveWidgets('renders the structure opened from the pattern', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternPages(variant);
      await tester.openPenStructure();

      await tester.expectGolden<PatternPages>(variant, suffix: 'structure');
    });

    testAdaptiveWidgets('renders the patterns that a bot uses', (
      tester,
      variant,
    ) async {
      await tester.pumpPatternPages(variant, agentName: 'andy');

      expect(find.byType(AgentPatternTable), findsOneWidget);
      await tester.expectGolden<PatternPages>(variant, suffix: 'agent');
    });
  });
}
