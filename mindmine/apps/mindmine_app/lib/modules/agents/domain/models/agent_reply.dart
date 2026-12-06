import 'package:equatable/equatable.dart';

enum NameRefusal { invalid, taken }

class AgentReply with EquatableMixin {
  const AgentReply.accepted()
    : isAccepted = true,
      refusalReason = null,
      nameRefusal = null;

  const AgentReply.refused({required this.refusalReason, this.nameRefusal})
    : isAccepted = false;

  final bool isAccepted;
  final String? refusalReason;
  final NameRefusal? nameRefusal;

  @override
  List<Object?> get props => [isAccepted, refusalReason, nameRefusal];
}
