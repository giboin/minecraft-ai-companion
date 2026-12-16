import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/pattern_editor.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/pattern_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

PatternEntry _sharedPen() =>
    adaptPatternEntry({...penDocumentJson, 'owner': 'shared'}) ??
    (throw StateError('The pen of the fixtures does not read'));

void _stayOn(String _) {}

void main() {
  testAdaptiveWidgets('tells that the server gave no pattern', (
    tester,
    variant,
  ) async {
    await tester.pumpApp(
      PatternEditor(entry: _sharedPen(), onStructureOpened: _stayOn),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(FakeMindServerService()),
      ],
    );
    await tester.pumpAndSettle();

    expect(find.text(tester.l10n.patternNoAnswer), findsOneWidget);
    await tester.expectGolden<PatternEditor>(variant, suffix: 'no_answer');
  });
}
