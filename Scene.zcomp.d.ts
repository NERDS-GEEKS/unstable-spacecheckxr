import { ZComponent, ContextManager, Observable, Animation, Layer, LayerClip, Event, ConstructorForComponent } from "@zcomponent/core";

import { Box as Box_0 } from "@zcomponent/three/lib/components/meshes/Box";
import { Breadcrumbs as Breadcrumbs_1 } from "@zcomponent/three/lib/components/curves/Breadcrumbs";
import { Button as Button_2 } from "@zcomponent/html/lib/button";
import { ActivateState as ActivateState_3 } from "@zcomponent/core/lib/behaviors/ActivateState";
import { CameraEnvironmentMap as CameraEnvironmentMap_4 } from "@zcomponent/zappar-three/lib/components/environments/CameraEnvironmentMap";
import { ChildrenBreadcrumbs as ChildrenBreadcrumbs_5 } from "@zcomponent/three/lib/components/curves/ChildrenBreadcrumbs";
import { DefaultCookieConsent as DefaultCookieConsent_6 } from "@zcomponent/core/lib/components/DefaultCookieConsent";
import { DefaultLoader as DefaultLoader_7 } from "@zcomponent/core/lib/components/DefaultLoader";
import { Group as Group_8 } from "@zcomponent/three/lib/components/Group";
import { MyBehavior as MyBehavior_9 } from "/MyBehavior";
import { DestinationSearchUI as DestinationSearchUI_10 } from "/src/components/DestinationSearchUI";
import { DirectionalLight as DirectionalLight_11 } from "@zcomponent/three/lib/components/lights/DirectionalLight";
import { DistanceCalculator as DistanceCalculator_12 } from "/src/components/distancecalculator";
import { Div as Div_13 } from "@zcomponent/html/lib/div";
import { namedispbehaviour as namedispbehaviour_14 } from "./namedispbehaviour";
import { datadisp as datadisp_15 } from "./datadisp";
import { POIDestinationMarker as POIDestinationMarker_16 } from "./Poidestinationmarker";
import { Elevator as Elevator_17 } from "@zcomponent/three-navigation/lib/components/Elevator";
import { FeedbackPopup as FeedbackPopup_18 } from "./src/components/FeedbackPopup";
import { HTML as HTML_19 } from "@zcomponent/three/lib/components/HTML";
import { FlexDisp as FlexDisp_20 } from "./FlexDisp";
import { MyNameBehaviour as MyNameBehaviour_21 } from "./MyNameBehaviour";
import { dataposition as dataposition_22 } from "./dataposition";
import { DynamicPoisBehaviour as DynamicPoisBehaviour_23 } from "./DynamicPoisBehaviour";
import { Image as Image_24 } from "@zcomponent/three/lib/components/Image";
import { imagebehavious as imagebehavious_25 } from "./imagebehavious";
import { MultiSetModel as MultiSetModel_26 } from "@zcomponent/three-multiset/lib/components/MultiSetModel";
import { Mesh as Mesh_27 } from "@zcomponent/three/lib/components/meshes/Mesh";
import { MultiSetAnchorGroup as MultiSetAnchorGroup_28 } from "@zcomponent/three-multiset/lib/components/MultiSetAnchorGroup";
import { MultiSetOcclusionMesh as MultiSetOcclusionMesh_29 } from "@zcomponent/three-multiset/lib/components/MultiSetOcclusionMesh";
import { NavigationConnection as NavigationConnection_30 } from "@zcomponent/three-navigation/lib/components/NavigationConnection";
import { NavigationMesh as NavigationMesh_31 } from "@zcomponent/three-navigation/lib/components/NavigationMesh";
import { NavigationRoute as NavigationRoute_32 } from "@zcomponent/three-navigation/lib/components/NavigationRoute";
import { distanceroute as distanceroute_33 } from "./distanceroute";
import { OffScreenArrowBehaviour as OffScreenArrowBehaviour_34 } from "./OffScreenArrowBehaviour";
import { customizeroute as customizeroute_35 } from "./customizeroute ";
import { Plane as Plane_36 } from "@zcomponent/three/lib/components/meshes/Plane";
import { Point as Point_37 } from "@zcomponent/three/lib/components/Point";
import { ElevatorStop as ElevatorStop_38 } from "@zcomponent/three-navigation/lib/components/ElevatorStop";
import { WorldTracker as WorldTracker_39 } from "@zcomponent/zappar-three/lib/components/trackers/WorldTracker";
import { WorldTrackingUI as WorldTrackingUI_40 } from "@zcomponent/zappar-three/lib/components/WorldTrackingUI";
import { customtrackingui as customtrackingui_41 } from "./customtrackingui";
import { ZapparCamera as ZapparCamera_42 } from "@zcomponent/zappar-three/lib/components/cameras/Camera";
import { default as customMedia_43 } from "./src/components/customMedia";
import { saveddisp as saveddisp_44 } from "./saveddisp";

interface ConstructorProps {
	/**
	 * The image to display
	 * 
	 * @zprop
	 * @zdefault "https://g3cb3b1c0924a5d-rho2ag4cklj4nhpl.adb.ap-hyderabad-1.oraclecloudapps.com/ords/ng/media/2"
	 * @ztype url
	 * @zvalues files *.+(jpg|jpeg|png)
	 */
	source: string;
}

/**
* @zcomponent
* @zicon zcomponent
* @ztag zcomponent
*/
declare class Comp extends ZComponent {

	constructor(contextManager: ContextManager, constructorProps: ConstructorProps);

	nodes: {
		Box: Box_0 & {
			behaviors: {

			}
		},
		Box_2: Box_0 & {
			behaviors: {

			}
		},
		Breadcrumbs: Breadcrumbs_1 & {
			behaviors: {

			}
		},
		Breakfast: Button_2 & {
			behaviors: {
				0: ActivateState_3,
				ActivateState: ActivateState_3,
			}
		},
		CameraEnvironmentMap: CameraEnvironmentMap_4 & {
			behaviors: {

			}
		},
		Car_Garagebutton: Button_2 & {
			behaviors: {
				0: ActivateState_3,
				ActivateState: ActivateState_3,
			}
		},
		ChildrenBreadcrumbs: ChildrenBreadcrumbs_5 & {
			behaviors: {

			}
		},
		DefaultCookieConsent: DefaultCookieConsent_6 & {
			behaviors: {

			}
		},
		DefaultLoader: DefaultLoader_7 & {
			behaviors: {

			}
		},
		Defaults: Group_8 & {
			behaviors: {

			}
		},
		Destination: Box_0 & {
			behaviors: {
				0: MyBehavior_9,
			}
		},
		Destination0: Button_2 & {
			behaviors: {
				0: ActivateState_3,
				ActivateState: ActivateState_3,
			}
		},
		DestinationSearchUI: DestinationSearchUI_10 & {
			behaviors: {

			}
		},
		Dining_button: Button_2 & {
			behaviors: {
				0: ActivateState_3,
				ActivateState: ActivateState_3,
			}
		},
		DirectionalLight: DirectionalLight_11 & {
			behaviors: {

			}
		},
		DistanceCalculator: DistanceCalculator_12 & {
			behaviors: {

			}
		},
		Div: Div_13 & {
			behaviors: {

			}
		},
		Div_2: Div_13 & {
			behaviors: {
				0: namedispbehaviour_14,
				namedispbehaviour: namedispbehaviour_14,
			}
		},
		Div_3: Div_13 & {
			behaviors: {
				0: datadisp_15,
				datadisp: datadisp_15,
			}
		},
		Div_4: Div_13 & {
			behaviors: {

			}
		},
		Div_5: Div_13 & {
			behaviors: {

			}
		},
		Div_6: Div_13 & {
			behaviors: {

			}
		},
		Div_7: Div_13 & {
			behaviors: {

			}
		},
		Div_8: Div_13 & {
			behaviors: {
				0: POIDestinationMarker_16,
				POIDestinationMarker: POIDestinationMarker_16,
			}
		},
		Div_9: Div_13 & {
			behaviors: {

			}
		},
		Elevator: Elevator_17 & {
			behaviors: {

			}
		},
		FeedbackPopup: FeedbackPopup_18 & {
			behaviors: {

			}
		},
		Greatroom: Button_2 & {
			behaviors: {
				0: ActivateState_3,
				ActivateState: ActivateState_3,
			}
		},
		HTML: HTML_19 & {
			behaviors: {

			}
		},
		HTML_10: HTML_19 & {
			behaviors: {

			}
		},
		HTML_2: HTML_19 & {
			behaviors: {
				0: FlexDisp_20,
				FlexDisp: FlexDisp_20,
			}
		},
		HTML_3: HTML_19 & {
			behaviors: {
				0: MyNameBehaviour_21,
				MyNameBehaviour: MyNameBehaviour_21,
			}
		},
		HTML_4: HTML_19 & {
			behaviors: {
				0: dataposition_22,
				dataposition: dataposition_22,
			}
		},
		HTML_5: HTML_19 & {
			behaviors: {
				0: DynamicPoisBehaviour_23,
				DynamicPoisBehaviour: DynamicPoisBehaviour_23,
			}
		},
		HTML_6: HTML_19 & {
			behaviors: {

			}
		},
		HTML_7: HTML_19 & {
			behaviors: {

			}
		},
		HTML_8: HTML_19 & {
			behaviors: {

			}
		},
		HTML_9: HTML_19 & {
			behaviors: {

			}
		},
		Image: Image_24 & {
			behaviors: {

			}
		},
		Image_2: Image_24 & {
			behaviors: {
				0: imagebehavious_25,
				imagebehavious: imagebehavious_25,
			}
		},
		Image_3: Image_24 & {
			behaviors: {

			}
		},
		Kitchen0: Button_2 & {
			behaviors: {
				0: ActivateState_3,
				ActivateState: ActivateState_3,
			}
		},
		Map_Preview: MultiSetModel_26 & {
			behaviors: {

			}
		},
		Mesh: Mesh_27 & {
			behaviors: {

			}
		},
		MultiSetAnchorGroup: MultiSetAnchorGroup_28 & {
			behaviors: {

			}
		},
		MultiSetOcclusionMesh: MultiSetOcclusionMesh_29 & {
			behaviors: {

			}
		},
		NavigationConnection: NavigationConnection_30 & {
			behaviors: {

			}
		},
		NavigationMesh: NavigationMesh_31 & {
			behaviors: {

			}
		},
		NavigationRoute: NavigationRoute_32 & {
			behaviors: {
				0: distanceroute_33,
				distanceroute: distanceroute_33,
				1: OffScreenArrowBehaviour_34,
				OffScreenArrowBehaviour: OffScreenArrowBehaviour_34,
				2: customizeroute_35,
				customizeroute: customizeroute_35,
			}
		},
		Office_button: Button_2 & {
			behaviors: {
				0: ActivateState_3,
				ActivateState: ActivateState_3,
			}
		},
		POI: Group_8 & {
			behaviors: {

			}
		},
		Plane: Plane_36 & {
			behaviors: {

			}
		},
		Plane_2: Plane_36 & {
			behaviors: {

			}
		},
		Point_0: Point_37 & {
			behaviors: {

			}
		},
		Point_1: Point_37 & {
			behaviors: {

			}
		},
		Stop_0: ElevatorStop_38 & {
			behaviors: {

			}
		},
		Stop_1: ElevatorStop_38 & {
			behaviors: {

			}
		},
		WorldTracker: WorldTracker_39 & {
			behaviors: {

			}
		},
		WorldTrackingUI: WorldTrackingUI_40 & {
			behaviors: {
				0: customtrackingui_41,
				customtrackingui: customtrackingui_41,
			}
		},
		ZapparCamera: ZapparCamera_42 & {
			behaviors: {

			}
		},
		customMedia: customMedia_43 & {
			behaviors: {

			}
		},
		dynamicpois: Box_0 & {
			behaviors: {
				0: DynamicPoisBehaviour_23,
				DynamicPoisBehaviour: DynamicPoisBehaviour_23,
			}
		},
		navigation_group: Group_8 & {
			behaviors: {

			}
		},
		saveddisp: Div_13 & {
			behaviors: {
				0: saveddisp_44,
				saveddisp: saveddisp_44,
			}
		},
		savedlocation: Box_0 & {
			behaviors: {
				0: DynamicPoisBehaviour_23,
				DynamicPoisBehaviour: DynamicPoisBehaviour_23,
			}
		},
		savedlocationbillboard: HTML_19 & {
			behaviors: {
				0: DynamicPoisBehaviour_23,
				DynamicPoisBehaviour: DynamicPoisBehaviour_23,
			}
		},
	};

	animation: Animation & { layers: {
		build: Layer & { clips: {
			rotation: LayerClip;
		}};
		fruits: Layer & { clips: {
			rotate: LayerClip;
		}};
		POI: Layer & { clips: {
			savedlocation0: LayerClip;
			DynamicPois0: LayerClip;
			Destination: LayerClip;
			Visible: LayerClip;
			CarGarage0: LayerClip;
			Greatroom0: LayerClip;
			Office: LayerClip;
			Kitchen0: LayerClip;
			BreakFast0: LayerClip;
			DiningRoom0: LayerClip;
		}};
		star: Layer & { clips: {

		}};
		offers: Layer & { clips: {
			OfferOff0: LayerClip;
			offerclips0: LayerClip;
		}};
		barbie: Layer & { clips: {
			rotation: LayerClip;
		}};
	}};

	/**
	 * The position, in 3D space, of this node relative to its parent. The three elements of the array correspond to the `x`, `y`, and `z` components of position.
	 * 
	 * @zprop
	 * @zdefault [0,0,0]
	 * @zgroup Transform
	 * @zgrouppriority 10
	 */
	public position: Observable<[x: number, y: number, z: number]>;

	/**
	 * The rotation, in three dimensions, of this node relative to its parent. The three elements of the array correspond to Euler angles - yaw, pitch and roll.
	 * 
	 * @zprop
	 * @zdefault [0,0,0]
	 * @zgroup Transform
	 * @zgrouppriority 10
	 */
	public rotation: Observable<[x: number, y: number, z: number]>;

	/**
	 * The scale, in three dimensions, of this node relative to its parent. The three elements of the array correspond to scales in the the `x`, `y`, and `z` axis.
	 * 
	 * @zprop
	 * @zdefault [1,1,1]
	 * @zgroup Transform
	 * @zgrouppriority 10
	 */
	public scale: Observable<[x: number, y: number, z: number]>;

	/**
	 * Determines if this object and its children are rendered to the screen.
	 * 
	 * @zprop
	 * @zdefault true
	 * @zgroup Appearance
	 * @zgrouppriority 11
	 */
	public visible: Observable<boolean>;
}

export default Comp;
