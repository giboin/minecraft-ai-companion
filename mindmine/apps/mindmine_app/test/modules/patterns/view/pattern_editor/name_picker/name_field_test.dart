import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_field.dart';

import '../../../../../helpers/pump_app.dart';

const _names = PatternNames(
  items: IListConst(['oak_log', 'oak_planks', 'stick', 'cobblestone']),
  blocks: ISetConst({'oak_log', 'oak_planks', 'cobblestone'}),
  looks: IMapConst({}),
  many: IListConst([
    ManyNameOption(
      name: 'wood',
      kind: .variants,
      items: IListConst(['oak_log', 'spruce_log']),
    ),
  ]),
  fields: IMapConst({'item': NameKind.item}),
  states: IMapConst({}),
  enchantments: IMapConst({}),
);

extension on WidgetTester {
  Future<List<String>> pumpNameField({WindowConfigData? variant}) async {
    final picks = <String>[];
    await pumpApp(
      SizedBox(
        width: 200,
        child: NameField(
          label: 'item',
          value: 'stick',
          names: _names,
          kind: .item,
          parameters: const IListConst([
            ParameterNameOption(name: '=wood', choices: 'oak, spruce'),
          ]),
          agentName: null,
          onChanged: picks.add,
        ),
      ),
      windowConfig: variant,
    );

    return picks;
  }

  Future<void> openMenu() async {
    await tap(find.text('stick'));
    await pump();
    await pump();
  }
}

void main() {
  testWidgets('the menu opens with the search focused, and a tap picks', (
    tester,
  ) async {
    final picks = await tester.pumpNameField();
    await tester.openMenu();
    final search = tester.widget<TextField>(find.byType(TextField));
    expect(search.focusNode?.hasFocus, isTrue);
    await tester.enterText(find.byType(TextField), 'oak');
    await tester.pump();
    expect(find.text('oak_planks'), findsOneWidget);
    expect(find.text('stick'), findsOneWidget);
    await tester.tap(find.text('oak_planks'));
    await tester.pump();
    expect(picks, equals(['oak_planks']));
  });

  testWidgets('Enter picks the first name found', (tester) async {
    final picks = await tester.pumpNameField();
    await tester.openMenu();

    await tester.enterText(find.byType(TextField), 'cobble');
    await tester.pump();
    await tester.testTextInput.receiveAction(.done);
    await tester.pump();

    expect(picks, equals(['cobblestone']));
  });

  testAdaptiveWidgets('renders the menu with the parameters and the names', (
    tester,
    variant,
  ) async {
    await tester.pumpNameField(variant: variant);
    await tester.openMenu();
    await tester.pumpAndSettle();

    await tester.expectGolden<MaterialApp>(variant, suffix: 'name_menu');
  });
}
