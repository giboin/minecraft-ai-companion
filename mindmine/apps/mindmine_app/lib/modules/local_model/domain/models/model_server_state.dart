import 'package:equatable/equatable.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';

sealed class ModelServerState with EquatableMixin {
  const ModelServerState();
}

class ModelServerStopped extends ModelServerState {
  const ModelServerStopped();

  @override
  List<Object?> get props => const [];
}

class ModelServerStarting extends ModelServerState {
  const ModelServerStarting(this.model);

  final LocalModel model;

  @override
  List<Object?> get props => [model];
}

class ModelServerReady extends ModelServerState {
  const ModelServerReady(this.model);

  final LocalModel model;

  @override
  List<Object?> get props => [model];
}

class ModelServerFailed extends ModelServerState {
  const ModelServerFailed(this.model, {required this.reason});

  final LocalModel model;
  final String reason;

  @override
  List<Object?> get props => [model, reason];
}

class ModelServerPortBusy extends ModelServerState {
  const ModelServerPortBusy(this.model);

  final LocalModel model;

  @override
  List<Object?> get props => [model];
}
