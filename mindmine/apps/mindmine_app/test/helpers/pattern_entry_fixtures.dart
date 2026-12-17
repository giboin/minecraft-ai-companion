import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_owner.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_step.dart';

const brokenProblems = IListConst([
  PatternProblem(path: '/steps/0', message: 'unknown step'),
]);

PatternEntry patternEntry(
  String name,
  PatternOwner owner, {
  String? agentName,
  String doc = '',
  IList<PatternProblem> problems = const IList.empty(),
  IList<PatternStep> steps = const IList.empty(),
}) => PatternEntry(
  name: name,
  doc: doc,
  owner: owner,
  agentName: agentName,
  parameters: const IList.empty(),
  example: null,
  steps: steps,
  problems: problems,
);
