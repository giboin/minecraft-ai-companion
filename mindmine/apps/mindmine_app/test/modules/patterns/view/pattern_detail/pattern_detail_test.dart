import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/view/pattern_detail/pattern_detail.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/pattern_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

const PatternIdentity _sharedPen = (
  name: 'pen',
  owner: .shared,
  agentName: null,
);
const PatternIdentity _starterBase = (
  name: 'starter_base',
  owner: .agent,
  agentName: 'andy',
);

void _stay() {}

void _stayOn(String _) {}

extension on WidgetTester {
  Future<void> pumpDetail(
    WindowConfigData variant,
    PatternIdentity identity, {
    Object patterns = patternsJson,
  }) async {
    await pumpApp(
      PatternDetail(
        identity: identity,
        entries: adaptPatterns(patterns),
        agentNames: testAgentNames,
        onClosed: _stay,
        onStructureOpened: _stayOn,
      ),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
      ],
    );
    await pump(const Duration(seconds: 1));
    await pumpAndSettle();
  }
}

void main() {
  group('PatternDetail', () {
    testAdaptiveWidgets('renders a pattern that the bot checks now', (
      tester,
      variant,
    ) async {
      await tester.pumpDetail(
        variant,
        _sharedPen,
        patterns: uncheckedPatternsJson,
      );

      await tester.expectGolden<PatternDetail>(variant, suffix: 'checking');
    });

    testAdaptiveWidgets('renders the steps of a pattern', (
      tester,
      variant,
    ) async {
      await tester.pumpDetail(variant, _sharedPen);

      await tester.ensureVisible(find.text(tester.l10n.editorAddStep));
      await tester.pumpAndSettle();

      await tester.expectGolden<PatternDetail>(variant, suffix: 'steps');
    });

    testAdaptiveWidgets('renders a broken pattern with its problems', (
      tester,
      variant,
    ) async {
      await tester.pumpDetail(variant, _starterBase);

      await tester.expectGolden<PatternDetail>(variant, suffix: 'broken');
    });
  });
}
