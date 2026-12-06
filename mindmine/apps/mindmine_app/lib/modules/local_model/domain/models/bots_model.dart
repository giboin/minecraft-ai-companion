import 'package:equatable/equatable.dart';
import 'package:mindmine/modules/local_model/domain/models/model_choice.dart';

class BotsModel with EquatableMixin {
  const BotsModel({required this.choice, required this.hasKey});

  final ModelChoice choice;
  final bool hasKey;

  @override
  List<Object?> get props => [choice, hasKey];
}
