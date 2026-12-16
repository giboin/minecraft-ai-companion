import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';

typedef CellPosition = ({int right, int up, int forward});

typedef CellSpan = ({CellPosition from, CellPosition to});

class StructureCell with EquatableMixin {
  const StructureCell({
    required this.position,
    required this.block,
    required this.facing,
    required this.state,
    required this.box,
  });

  final CellPosition position;
  final String block;
  final String? facing;
  final IMap<String, String> state;
  final int? box;

  @override
  List<Object?> get props => [position, block, facing, state, box];
}

class StructureLayout with EquatableMixin {
  const StructureLayout({
    required this.cells,
    required this.marks,
    required this.args,
    required this.base,
    required this.problems,
  });

  final IList<StructureCell> cells;
  final IMap<String, CellPosition> marks;
  final IMap<String, String> args;
  final int base;
  final IList<PatternProblem> problems;

  @override
  List<Object?> get props => [cells, marks, args, base, problems];
}

sealed class StructureLayoutAnswer {
  const StructureLayoutAnswer();
}

class StructureLaidOut extends StructureLayoutAnswer {
  const StructureLaidOut(this.layout);

  final StructureLayout layout;
}

class StructureNotLaidOut extends StructureLayoutAnswer {
  const StructureNotLaidOut(this.reason, {this.problems = const IList.empty()});

  final String reason;
  final IList<PatternProblem> problems;
}
