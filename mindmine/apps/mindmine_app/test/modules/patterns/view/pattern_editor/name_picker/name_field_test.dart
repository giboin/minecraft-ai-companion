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
      kind: ManyKind.variants,
      items: IListConst(['oak_log', 'spruce_log']),
    ),
  ]),
  fields: IMapConst({'item': NameKind.item}),
);

void main() {
  testWidgets('the menu opens with the search focused, and a tap picks', (
    tester,
  ) async {
    String? picked;
    await tester.pumpApp(
      SizedBox(
        width: 200,
        child: NameField(
          label: 'item',
          value: 'stick',
          names: _names,
          kind: NameKind.item,
          parameters: const IListConst([
            ParameterNameOption(name: '=wood', choices: 'oak, spruce'),
          ]),
          agentName: null,
          onChanged: (name) => picked = name,
        ),
      ),
    );
    await tester.tap(find.text('stick'));
    await tester.pump();
    await tester.pump();
    final search = tester.widget<TextField>(find.byType(TextField));
    expect(search.focusNode?.hasFocus, isTrue);
    await tester.enterText(find.byType(TextField), 'oak');
    await tester.pump();
    expect(find.text('oak_planks'), findsOneWidget);
    expect(find.text('stick'), findsOneWidget);
    await tester.tap(find.text('oak_planks'));
    await tester.pump();
    expect(picked, 'oak_planks');
  });
}
