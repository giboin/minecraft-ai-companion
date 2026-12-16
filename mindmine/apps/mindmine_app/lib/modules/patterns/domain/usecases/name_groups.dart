import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';

enum NameGroupKind { parameters, many, items }

typedef NameGroup = ({NameGroupKind kind, IList<NameOption> options});

IList<NameGroup> nameGroups({
  required PatternNames names,
  required NameKind kind,
  required IList<ParameterNameOption> parameters,
  required String query,
}) {
  final search = query.trim().toLowerCase();
  bool fits(String name) => name.toLowerCase().contains(search);
  bool placeable(String item) => kind == .item || names.blocks.contains(item);

  IList<NameOption> ranked(Iterable<NameOption> options) {
    final found = options.where((option) => fits(option.name)).toList();
    bool starts(NameOption option) =>
        option.name.toLowerCase().startsWith(search);

    return [...found.where(starts), ...found.whereNot(starts)].lock;
  }

  return [
    (kind: NameGroupKind.parameters, options: ranked(parameters)),
    (
      kind: NameGroupKind.many,
      options: ranked(names.many.where((many) => many.items.every(placeable))),
    ),
    (
      kind: NameGroupKind.items,
      options: ranked(
        names.items
            .where(placeable)
            .map((item) => ItemNameOption(name: item, look: names.looks[item])),
      ),
    ),
  ].where((group) => group.options.isNotEmpty).toIList();
}

NameOption? knownName({
  required PatternNames names,
  required IList<ParameterNameOption> parameters,
  required String name,
}) =>
    parameters.where((parameter) => parameter.name == name).firstOrNull ??
    names.many.where((many) => many.name == name).firstOrNull ??
    (names.items.contains(name)
        ? ItemNameOption(name: name, look: names.looks[name])
        : null);
