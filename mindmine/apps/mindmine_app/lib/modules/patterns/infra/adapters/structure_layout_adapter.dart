import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_entry_adapter.dart';

const _noReason = '';

StructureLayoutAnswer adaptStructureLayout(Object? response) =>
    switch (response) {
      {
        'success': true,
        'cells': final List<Object?> cells,
        'marks': final Map<String, Object?> marks,
        'args': final Map<String, Object?> args,
      } =>
        StructureLaidOut(
          StructureLayout(
            cells: cells.map(_adaptCell).nonNulls.toIList(),
            marks: {
              for (final MapEntry(:key, :value) in marks.entries)
                key: ?_positionOf(value),
            }.lock,
            args: {
              for (final MapEntry(:key, :value) in args.entries)
                if (value != null) key: '$value',
            }.lock,
            base: switch (response['base']) {
              final int base => base,
              _ => 0,
            },
            problems: adaptProblems(response['problems']),
          ),
        ),
      {'error': final String error} => StructureNotLaidOut(
        error,
        problems: adaptProblems(response['problems']),
      ),
      _ => const StructureNotLaidOut(_noReason),
    };

StructureCell? _adaptCell(Object? json) => switch (json) {
  {
    'x': final int right,
    'y': final int up,
    'z': final int forward,
    'block': final String block,
    'box': final int? box,
  } =>
    StructureCell(
      position: (right: right, up: up, forward: forward),
      block: block,
      facing: switch (json['facing']) {
        final String facing => facing,
        _ => null,
      },
      state: switch (json['state']) {
        final Map<String, Object?> state => {
          for (final MapEntry(:key, :value) in state.entries)
            if (value != null) key: '$value',
        }.lock,
        _ => const IMap.empty(),
      },
      box: box,
    ),
  _ => null,
};

CellPosition? _positionOf(Object? json) => switch (json) {
  [final int right, final int up, final int forward] => (
    right: right,
    up: up,
    forward: forward,
  ),
  _ => null,
};
