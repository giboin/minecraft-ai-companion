import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// What every panel of the structure editor reads: the structure as written,
// the cells the bot laid out from it, and what can be put in it.
class StructureScene {
  const StructureScene({
    required this.name,
    required this.structure,
    required this.layout,
    required this.names,
    required this.choices,
    required this.parameters,
    required this.agentName,
    required this.problems,
    required this.previewProblems,
  });

  final String name;
  final StructureDocument structure;
  final StructureLayout? layout;
  final PatternNames names;
  final IList<ParameterNameOption> choices;
  final IMap<String, ParameterDocument> parameters;
  final String? agentName;
  final IList<PatternProblem> problems;
  final IList<PatternProblem> previewProblems;

  IMap<String, String> get args => layout?.args ?? const IMap.empty();
}
