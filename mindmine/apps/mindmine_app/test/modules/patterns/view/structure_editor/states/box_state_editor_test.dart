import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_box_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/states/box_state_editor.dart';

import '../../../../../helpers/pump_app.dart';
import '../../../../../helpers/tester_localizations.dart';

final _states = IMap<String, IList<String>>({
  'type': ['top', 'bottom', 'double'].lock,
  'waterlogged': ['false', 'true'].lock,
});

extension on WidgetTester {
  Future<List<BoxDocument>> pumpEditor(BoxDocument box) async {
    final changes = <BoxDocument>[];
    await pumpApp(
      BoxStateEditor(box: box, states: _states, onChanged: changes.add),
    );
    await pumpAndSettle();

    return changes;
  }
}

void main() {
  final slab = IMap<String, Object?>(const {
    'block': 'oak_slab',
    'state': {'type': 'top'},
  });

  testWidgets('changes a state to a value that the block takes', (
    tester,
  ) async {
    final changes = await tester.pumpEditor(slab);

    await tester.tap(find.text('top'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('double').last);
    await tester.pumpAndSettle();

    expect(
      boxState(changes.lastOrNull ?? const IMap.empty()),
      equals(IMap(const {'type': 'double'})),
    );
  });

  testWidgets('adds a state that the zone does not set yet', (tester) async {
    final changes = await tester.pumpEditor(slab);

    await tester.tap(find.text(tester.l10n.structureAddState));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(MenuItemButton, 'waterlogged'));
    await tester.pumpAndSettle();

    expect(
      boxState(changes.lastOrNull ?? const IMap.empty()),
      equals(IMap(const {'type': 'top', 'waterlogged': 'false'})),
    );
  });

  testWidgets('removes a state', (tester) async {
    final changes = await tester.pumpEditor(slab);

    await tester.tap(find.byTooltip(tester.l10n.structureRemoveState('type')));
    await tester.pumpAndSettle();

    expect(changes.lastOrNull?.containsKey('state'), isFalse);
  });
}
