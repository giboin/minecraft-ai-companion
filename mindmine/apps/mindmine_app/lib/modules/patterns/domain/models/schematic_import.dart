import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_change.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';

class SchematicImport with EquatableMixin {
  const SchematicImport({
    required this.pattern,
    required this.cellCount,
    required this.partCount,
    required this.renamedBlocks,
    required this.leftOutBlocks,
    required this.droppedStates,
    required this.change,
  });

  final PatternEntry pattern;
  final int cellCount;
  final int partCount;
  final IMap<String, int> renamedBlocks;
  final IMap<String, int> leftOutBlocks;
  final IMap<String, int> droppedStates;
  final PatternChangeDone change;

  @override
  List<Object?> get props => [
    pattern,
    cellCount,
    partCount,
    renamedBlocks,
    leftOutBlocks,
    droppedStates,
    change,
  ];
}

class SchematicFile with EquatableMixin {
  const SchematicFile({required this.fileName, required this.bytes});

  final String fileName;
  final IList<int> bytes;

  @override
  List<Object?> get props => [fileName, bytes];
}
