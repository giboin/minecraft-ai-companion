import 'package:equatable/equatable.dart';

sealed class BotServerState with EquatableMixin {
  const BotServerState();
}

class BotServerRunning extends BotServerState {
  const BotServerRunning();

  @override
  List<Object?> get props => const [];
}

class BotServerFailed extends BotServerState {
  const BotServerFailed({required this.reason});

  final String reason;

  @override
  List<Object?> get props => [reason];
}
