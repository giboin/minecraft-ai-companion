import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_names_adapter.dart';

Map<String, Object?> _namesWith(Map<String, Object?> names) => {
  'names': {
    'items': <Object?>[],
    'overlay': 'potion_overlay',
    'many': <Object?>[],
    'fields': <String, Object?>{},
    ...names,
  },
};

void main() {
  test('reads the items and the blocks among them', () {
    final names = adaptPatternNames(
      _namesWith({
        'items': [
          {'name': 'stone', 'block': true},
          {'name': 'stick'},
          {'name': 'torch', 'block': 'yes'},
          {'block': true},
          'apple',
        ],
      }),
    );

    expect(names.items, equals(['stone', 'stick', 'torch']));
    expect(names.blocks, equals(ISet(const {'stone'})));
  });

  test('reads the look of a potion with the overlay of the answer', () {
    final names = adaptPatternNames(
      _namesWith({
        'items': [
          {
            'name': 'potion_of_healing',
            'look': {'bottle': 'potion', 'tint': '#F82423'},
          },
          {
            'name': 'potion_of_luck',
            'look': {'bottle': 'potion', 'tint': '339900'},
          },
          {
            'name': 'potion_of_nothing',
            'look': {'bottle': 'potion', 'tint': '#nothing'},
          },
          {
            'name': 'splash_potion',
            'look': {'bottle': 'splash_potion'},
          },
        ],
      }),
    );

    expect(
      names.looks,
      equals(
        IMap(const {
          'potion_of_healing': ItemLook(
            base: 'potion',
            overlay: 'potion_overlay',
            tint: Color(0xFFF82423),
          ),
          'potion_of_luck': ItemLook(
            base: 'potion',
            overlay: 'potion_overlay',
            tint: Color(0xFF339900),
          ),
        }),
      ),
    );
  });

  test('reads the groups of names, with variants for an unknown kind', () {
    final names = adaptPatternNames(
      _namesWith({
        'many': [
          {
            'name': 'planks',
            'kind': 'variants',
            'items': ['oak_planks', 3, 'birch_planks'],
          },
          {
            'name': 'pickaxes',
            'kind': 'tier',
            'items': ['stone_pickaxe'],
          },
          {
            'name': 'food',
            'kind': 'snacks',
            'items': ['bread'],
          },
          {'name': 'broken', 'kind': 'meals'},
        ],
      }),
    );

    expect(
      names.many,
      equals([
        ManyNameOption(
          name: 'planks',
          kind: .variants,
          items: ['oak_planks', 'birch_planks'].lock,
        ),
        ManyNameOption(
          name: 'pickaxes',
          kind: .tier,
          items: ['stone_pickaxe'].lock,
        ),
        ManyNameOption(name: 'food', kind: .variants, items: ['bread'].lock),
      ]),
    );
  });

  test('reads the kind of each field and leaves out the unknown ones', () {
    final names = adaptPatternNames(
      _namesWith({
        'fields': {
          'item': 'item',
          'block': 'block',
          'animal': 'mob',
          'count': 3,
        },
      }),
    );

    expect(
      names.fields,
      equals(IMap(const {'item': NameKind.item, 'block': NameKind.block})),
    );
  });

  test('reads no name when a part of the answer is missing or wrong', () {
    expect(adaptPatternNames(null), equals(PatternNames.empty));
    expect(
      adaptPatternNames(const {'names': <String, Object?>{}}),
      equals(PatternNames.empty),
    );
    expect(
      adaptPatternNames({
        'names': {
          'items': <Object?>[],
          'many': <Object?>[],
          'fields': <String, Object?>{},
        },
      }),
      equals(PatternNames.empty),
    );
    expect(
      adaptPatternNames(_namesWith({'overlay': null})),
      equals(PatternNames.empty),
    );
  });

  test('reads the states of each block and the enchantments of each item', () {
    final names = adaptPatternNames(
      _namesWith({
        'states': {
          'oak_slab': {
            'type': ['top', 'bottom'],
          },
          'stone': 'none',
        },
        'enchantable': {
          'bow': ['power', 'flame'],
          'stick': 3,
        },
      }),
    );

    expect(
      names.states,
      equals(
        IMap({
          'oak_slab': IMap({
            'type': ['top', 'bottom'].lock,
          }),
          'stone': const IMap<String, IList<String>>.empty(),
        }),
      ),
    );
    expect(
      names.enchantments,
      equals(
        IMap({
          'bow': ['power', 'flame'].lock,
          'stick': const IList<String>.empty(),
        }),
      ),
    );
  });
}
