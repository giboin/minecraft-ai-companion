import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/usecases/name_groups.dart';

const _potionLook = ItemLook(
  base: 'potion',
  overlay: 'potion_overlay',
  tint: Color(0xFFFF0000),
);
const _planks = ManyNameOption(
  name: 'planks',
  kind: .variants,
  items: IListConst(['oak_planks', 'birch_planks']),
);
const _stones = ManyNameOption(
  name: 'stones',
  kind: .variants,
  items: IListConst(['stone', 'cobblestone']),
);
const _names = PatternNames(
  items: IListConst([
    'oak_planks',
    'birch_planks',
    'stone',
    'cobblestone',
    'potion_of_healing',
  ]),
  blocks: ISetConst({'oak_planks', 'stone', 'cobblestone'}),
  looks: IMapConst({'potion_of_healing': _potionLook}),
  many: IListConst([_planks, _stones]),
  fields: IMapConst({}),
  states: IMapConst({}),
  enchantments: IMapConst({}),
);
const _wood = ParameterNameOption(name: '=wood', choices: 'oak, birch');

IList<String> _namesOf(IList<NameGroup> groups, NameGroupKind kind) => groups
    .where((group) => group.kind == kind)
    .expand((group) => group.options.map((option) => option.name))
    .toIList();

void main() {
  group('nameGroups', () {
    test('gives the parameters, the groups of names and the items', () {
      final groups = nameGroups(
        names: _names,
        kind: .item,
        parameters: const IListConst([_wood]),
        query: '',
      );

      expect(
        groups.map((group) => group.kind),
        equals(<NameGroupKind>[.parameters, .many, .items]),
      );
      expect(_namesOf(groups, .many), equals(['planks', 'stones']));
      expect(_namesOf(groups, .items), equals(_names.items));
    });

    test('keeps the blocks only for a block field', () {
      final groups = nameGroups(
        names: _names,
        kind: .block,
        parameters: const IList.empty(),
        query: '',
      );

      expect(_namesOf(groups, .many), equals(['stones']));
      expect(
        _namesOf(groups, .items),
        equals(['oak_planks', 'stone', 'cobblestone']),
      );
    });

    test('gives the look of an item', () {
      final groups = nameGroups(
        names: _names,
        kind: .item,
        parameters: const IList.empty(),
        query: 'healing',
      );

      expect(
        groups.firstOrNull?.options,
        equals([
          const ItemNameOption(name: 'potion_of_healing', look: _potionLook),
        ]),
      );
    });

    test('puts the names that start with the query first', () {
      final groups = nameGroups(
        names: _names,
        kind: .item,
        parameters: const IList.empty(),
        query: '  STONE ',
      );

      expect(_namesOf(groups, .items), equals(['stone', 'cobblestone']));
      expect(_namesOf(groups, .many), equals(['stones']));
    });

    test('leaves out the groups with no name that fits', () {
      final groups = nameGroups(
        names: _names,
        kind: .item,
        parameters: const IListConst([_wood]),
        query: 'wood',
      );

      expect(
        groups.map((group) => group.kind),
        equals(<NameGroupKind>[.parameters]),
      );
    });

    test('gives no group when nothing fits or nothing is known', () {
      expect(
        nameGroups(
          names: _names,
          kind: .item,
          parameters: const IList.empty(),
          query: 'diamond',
        ),
        isEmpty,
      );
      expect(
        nameGroups(
          names: .empty,
          kind: .block,
          parameters: const IList.empty(),
          query: '',
        ),
        isEmpty,
      );
    });
  });

  group('knownName', () {
    test('finds a parameter, a group of names or an item', () {
      expect(
        knownName(
          names: _names,
          parameters: const IListConst([_wood]),
          name: '=wood',
        ),
        equals(_wood),
      );
      expect(
        knownName(
          names: _names,
          parameters: const IList.empty(),
          name: 'planks',
        ),
        equals(_planks),
      );
      expect(
        knownName(
          names: _names,
          parameters: const IList.empty(),
          name: 'potion_of_healing',
        ),
        equals(
          const ItemNameOption(name: 'potion_of_healing', look: _potionLook),
        ),
      );
    });

    test('gives nothing for a name that is not known', () {
      expect(
        knownName(
          names: _names,
          parameters: const IList.empty(),
          name: 'Stone',
        ),
        isNull,
      );
      expect(
        knownName(names: _names, parameters: const IList.empty(), name: ''),
        isNull,
      );
    });
  });
}
