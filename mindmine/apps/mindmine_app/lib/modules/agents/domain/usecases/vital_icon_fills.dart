import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/agents/domain/models/vital_icon_fill.dart';

const _pointsPerIcon = 2;

IList<VitalIconFill> vitalIconFills({
  required int? value,
  required int? maximum,
}) {
  final maximumPoints = maximum ?? 0;
  if (maximumPoints <= 0) return const IList.empty();
  final points = (value ?? 0).clamp(0, maximumPoints);

  return Iterable.generate(
    (maximumPoints / _pointsPerIcon).ceil(),
    (iconIndex) => _fillOf(points - iconIndex * _pointsPerIcon),
  ).toIList();
}

VitalIconFill _fillOf(int pointsLeft) => switch (pointsLeft) {
  >= _pointsPerIcon => .full,
  > 0 => .half,
  _ => .empty,
};
