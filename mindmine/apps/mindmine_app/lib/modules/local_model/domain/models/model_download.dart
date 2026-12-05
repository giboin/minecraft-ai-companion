import 'package:equatable/equatable.dart';

class ModelDownload with EquatableMixin {
  const ModelDownload({required this.receivedBytes, required this.totalBytes});

  final int receivedBytes;
  final int totalBytes;

  double? get fraction => totalBytes > 0 ? receivedBytes / totalBytes : null;

  @override
  List<Object?> get props => [receivedBytes, totalBytes];
}
