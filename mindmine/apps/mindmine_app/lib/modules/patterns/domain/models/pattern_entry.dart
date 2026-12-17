import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_owner.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_parameter.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_step.dart';

typedef PatternIdentity = ({
  String name,
  PatternOwner owner,
  String? agentName,
});

class PatternEntry with EquatableMixin {
  const PatternEntry({
    required this.name,
    required this.doc,
    required this.owner,
    required this.agentName,
    required this.parameters,
    required this.example,
    required this.steps,
    required this.problems,
  });

  final String name;
  final String doc;
  final PatternOwner owner;
  final String? agentName;
  final IList<PatternParameter> parameters;
  final String? example;
  final IList<PatternStep> steps;
  final IList<PatternProblem>? problems;

  bool get isChecked => problems != null;

  bool get isBroken => problems?.isNotEmpty ?? false;

  bool get isPlayerOwned => owner == .shared || owner == .agent;

  PatternIdentity get identity =>
      (name: name, owner: owner, agentName: agentName);

  @override
  List<Object?> get props => [
    name,
    doc,
    owner,
    agentName,
    parameters,
    example,
    steps,
    problems,
  ];
}
