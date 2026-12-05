import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/type.dart';

const flutterPackage = 'flutter';
const flutterAnimatePackage = 'flutter_animate';
const materialUiPackage = 'material_ui';

bool isElementFromPackage(Element? element, String package) =>
    element?.library?.uri.toString().startsWith('package:$package/') ?? false;

bool isTypeFromPackage(DartType? type, String name, String package) =>
    type is InterfaceType &&
    [type, ...type.allSupertypes].any(
      (candidate) =>
          candidate.element.name == name &&
          isElementFromPackage(candidate.element, package),
    );

bool isCoreCollection(DartType? type) =>
    type is InterfaceType &&
    type.element.library.isDartCore &&
    const {'List', 'Set', 'Map'}.contains(type.element.name);

bool isSdkMutableCollection(DartType? type) =>
    type is InterfaceType &&
    _isSdkCollectionLibrary(type.element.library) &&
    [type, ...type.allSupertypes].any(
      (candidate) =>
          candidate.element.library.isDartCore &&
          const {
            'Iterable',
            'Map',
            'StringSink',
          }.contains(candidate.element.name),
    );

bool _isSdkCollectionLibrary(LibraryElement library) =>
    library.isDartCore || library.uri.toString() == 'dart:collection';
