import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/usecases/block_states.dart';

final _slabStates = IMap({
  'type': IList(const ['top', 'bottom']),
});

final _names = PatternNames(
  items: PatternNames.empty.items,
  blocks: PatternNames.empty.blocks,
  looks: PatternNames.empty.looks,
  many: PatternNames.empty.many,
  fields: PatternNames.empty.fields,
  states: IMap({'oak_slab': _slabStates}),
  enchantments: PatternNames.empty.enchantments,
);

void main() {
  test('reads the states of a block with the values of the preview', () {
    final args = IMap(const {'wood': 'oak', 'slab': 'oak_slab'});

    expect(blockStates(_names, '{wood}_slab', args), equals(_slabStates));
    expect(blockStates(_names, '=slab', args), equals(_slabStates));
    expect(blockStates(_names, 'stone', args), isEmpty);
  });
}
