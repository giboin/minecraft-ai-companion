import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/usecases/item_enchantments.dart';

final _names = PatternNames(
  items: PatternNames.empty.items,
  blocks: PatternNames.empty.blocks,
  looks: PatternNames.empty.looks,
  many: PatternNames.empty.many,
  fields: PatternNames.empty.fields,
  states: PatternNames.empty.states,
  enchantments: IMap({
    'bow': IList(const ['power', 'infinity']),
    'trident': IList(const ['loyalty', 'power']),
  }),
);

void main() {
  test('offers the enchantments that the item takes', () {
    expect(enchantmentsFor(_names, 'bow'), equals(['power', 'infinity']));
  });

  test('offers every enchantment once, in order, for an unknown item', () {
    expect(
      enchantmentsFor(_names, '=weapon'),
      equals(['infinity', 'loyalty', 'power']),
    );
  });
}
