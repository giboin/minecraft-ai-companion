import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/usecases/name_groups.dart';
import 'package:mindmine/modules/patterns/domain/usecases/name_picker_rows.dart';

const _stone = ItemNameOption(name: 'stone');
const _cobblestone = ItemNameOption(name: 'cobblestone');
const _wood = ParameterNameOption(name: '=wood', choices: 'oak, birch');

final IList<NameGroup> _groups = [
  (
    kind: NameGroupKind.parameters,
    options: const IListConst<NameOption>([_wood]),
  ),
  (
    kind: NameGroupKind.items,
    options: const IListConst<NameOption>([_stone, _cobblestone]),
  ),
].lock;

String _rowText(NamePickerRow row) => switch (row) {
  NamePickerTitle(:final kind) => 'title ${kind?.name ?? 'typed'}',
  NamePickerOption(:final option) => 'option ${option.name}',
  NamePickerKeep(:final name) => 'keep $name',
};

void main() {
  group('namePickerRows', () {
    test('gives a title, then the options, for each group', () {
      expect(
        namePickerRows(groups: _groups, query: '').map(_rowText),
        equals([
          'title parameters',
          'option =wood',
          'title items',
          'option stone',
          'option cobblestone',
        ]),
      );
    });

    test('offers to keep a typed name that no option has', () {
      expect(
        namePickerRows(groups: _groups, query: ' granite ').map(_rowText),
        equals([
          'title parameters',
          'option =wood',
          'title items',
          'option stone',
          'option cobblestone',
          'title typed',
          'keep granite',
        ]),
      );
    });

    test('does not offer to keep a name that an option has', () {
      expect(
        namePickerRows(groups: _groups, query: ' stone ').map(_rowText),
        isNot(contains('keep stone')),
      );
    });

    test('does not offer to keep a blank query', () {
      expect(
        namePickerRows(groups: const IList.empty(), query: '   '),
        isEmpty,
      );
    });

    test('offers to keep a typed name with no group', () {
      expect(
        namePickerRows(
          groups: const IList.empty(),
          query: 'granite',
        ).map(_rowText),
        equals(['title typed', 'keep granite']),
      );
    });
  });

  test('pickIndexes leaves out the titles', () {
    final rows = namePickerRows(groups: _groups, query: 'granite');

    expect(pickIndexes(rows), equals([1, 3, 4, 6]));
    expect(pickIndexes(const IList.empty()), isEmpty);
  });

  test('pickedName gives the name of an option or a kept name', () {
    expect(pickedName(const NamePickerOption(_stone)), equals('stone'));
    expect(pickedName(const NamePickerKeep('granite')), equals('granite'));
    expect(pickedName(const NamePickerTitle(.items)), isNull);
  });
}
