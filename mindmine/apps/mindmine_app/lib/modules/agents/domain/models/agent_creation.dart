import 'package:equatable/equatable.dart';

class AgentCreation with EquatableMixin {
  const AgentCreation.created() : isCreated = true, refusalReason = null;

  const AgentCreation.refused({required this.refusalReason})
    : isCreated = false;

  final bool isCreated;
  final String? refusalReason;

  @override
  List<Object?> get props => [isCreated, refusalReason];
}
