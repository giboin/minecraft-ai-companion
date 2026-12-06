import 'package:equatable/equatable.dart';

sealed class ModelChoice with EquatableMixin {
  const ModelChoice({required this.modelName});

  final String modelName;
}

class AppModelChoice extends ModelChoice {
  const AppModelChoice({required super.modelName});

  @override
  List<Object?> get props => [modelName];
}

class ServerModelChoice extends ModelChoice {
  const ServerModelChoice({required this.address, required super.modelName});

  final String address;

  @override
  List<Object?> get props => [address, modelName];
}

class ServiceModelChoice extends ModelChoice {
  const ServiceModelChoice({required this.api, required super.modelName});

  final String api;

  @override
  List<Object?> get props => [api, modelName];
}
