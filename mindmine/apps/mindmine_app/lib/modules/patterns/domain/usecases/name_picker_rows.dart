import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/usecases/name_groups.dart';

sealed class NamePickerRow {
  const NamePickerRow();
}

class NamePickerTitle extends NamePickerRow {
  const NamePickerTitle(this.kind);

  final NameGroupKind? kind;
}

class NamePickerOption extends NamePickerRow {
  const NamePickerOption(this.option);

  final NameOption option;
}

class NamePickerKeep extends NamePickerRow {
  const NamePickerKeep(this.name);

  final String name;
}

IList<NamePickerRow> namePickerRows({
  required IList<NameGroup> groups,
  required String query,
}) {
  final typed = query.trim();
  final isListed = groups.any(
    (group) => group.options.any((option) => option.name == typed),
  );

  return [
    for (final group in groups) ...[
      NamePickerTitle(group.kind),
      for (final option in group.options) NamePickerOption(option),
    ],
    if (typed.isNotEmpty && !isListed) ...[
      const NamePickerTitle(null),
      NamePickerKeep(typed),
    ],
  ].lock;
}

IList<int> pickIndexes(IList<NamePickerRow> rows) => [
  for (final (index, row) in rows.indexed)
    if (row is! NamePickerTitle) index,
].lock;

String? pickedName(NamePickerRow row) => switch (row) {
  NamePickerTitle() => null,
  NamePickerOption(:final option) => option.name,
  NamePickerKeep(:final name) => name,
};
