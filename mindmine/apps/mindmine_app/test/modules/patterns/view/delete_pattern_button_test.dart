import 'package:adaptive_test/adaptive_test.dart';
import 'package:collection/collection.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/view/delete_pattern_button.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine/shared/view/confirm_dialog.dart';

import '../../../helpers/pattern_fixtures.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/tester_localizations.dart';

final _entries = adaptPatterns(patternsJson);

PatternEntry? _sharedPen() =>
    _entries.firstWhereOrNull((entry) => entry.isPlayerOwned);

extension on WidgetTester {
  Future<({PatternsMindServer server, List<void> deletions})> pumpDeleteButton(
    WindowConfigData variant,
  ) async {
    final server = PatternsMindServer();
    final deletions = <void>[];
    final entry = _sharedPen();
    if (entry == null) throw StateError('The fixtures hold no player pattern');
    await pumpApp(
      DeletePatternButton(
        entry: entry,
        entries: _entries,
        agentNames: testAgentNames,
        onDeleted: () => deletions.add(null),
      ),
      windowConfig: variant,
      overrides: [mindServerServiceProvider.overrideWithValue(server)],
    );
    await pumpAndSettle();
    server.emittedEvents.clear();

    return (server: server, deletions: deletions);
  }
}

void main() {
  group('DeletePatternButton', () {
    testAdaptiveWidgets('asks to confirm and tells what the bots lose', (
      tester,
      variant,
    ) async {
      await tester.pumpDeleteButton(variant);

      await tester.tap(find.text(tester.l10n.patternDelete));
      await tester.pumpAndSettle();

      await tester.expectGolden<ConfirmDialog>(
        variant,
        suffix: 'delete_pattern',
      );
    });

    testAdaptiveWidgets('sends nothing when the player cancels', (
      tester,
      variant,
    ) async {
      final (:server, :deletions) = await tester.pumpDeleteButton(variant);

      await tester.tap(find.text(tester.l10n.patternDelete));
      await tester.pumpAndSettle();
      await tester.tap(find.text(tester.l10n.cancel));
      await tester.pumpAndSettle();

      expect(server.emittedEvents, isEmpty);
      expect(deletions, isEmpty);
    });

    testAdaptiveWidgets('deletes the pattern after the confirmation', (
      tester,
      variant,
    ) async {
      final (:server, :deletions) = await tester.pumpDeleteButton(variant);

      await tester.tap(find.text(tester.l10n.patternDelete));
      await tester.pumpAndSettle();
      await tester.tap(find.text(tester.l10n.patternDeleteConfirm));
      await tester.pumpAndSettle();

      expect(
        server.emittedEvents.firstOrNull,
        equals(['delete-pattern', 'pen', null]),
      );
      expect(deletions, hasLength(1));
    });

    testAdaptiveWidgets('tells the refusal of the server', (
      tester,
      variant,
    ) async {
      final (:server, :deletions) = await tester.pumpDeleteButton(variant);
      server.respond('delete-pattern', const {'error': 'The file is locked.'});

      await tester.tap(find.text(tester.l10n.patternDelete));
      await tester.pumpAndSettle();
      await tester.tap(find.text(tester.l10n.patternDeleteConfirm));
      await tester.pumpAndSettle();

      expect(find.text('The file is locked.'), findsOneWidget);
      expect(deletions, isEmpty);
    });
  });
}
