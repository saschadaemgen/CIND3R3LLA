/**
 * Everyday questions where a wrong answer hurts somebody (CCB-S6-052, D-332).
 *
 * THE FINDING. "My bicycle brake still squeaks, what now?" was answered with fresh oil. The model says
 * such things with the same ease as the right ones, so for these subjects a law goes along that says
 * what is never to be advised and when it belongs to somebody who has learned it. PURE.
 */
const SUBJECTS =
  /(?<![\p{L}])(?:brake\p{L}*|brems\p{L}*|steering|lenkung|airbag|jack(?:ing)? up|wagenheber|tyres?|tires?|reifen|gas (?:leak|smell|stove|bottle|boiler|heater|pipe|cooker)|smell\p{L}* (?:of )?gas|gasger(?:u|ü|ue)ch\p{L}*|riecht nach gas|gasherd|gastherme|gasflasche|gasleitung|gasheizung|propan\p{L}*|carbon monoxide|kohlenmonoxid|chimney|kamin|barbecue indoors|grill\p{L}* (?:indoors|drinnen|in der wohnung)|socket|outlet|fuse|mains|wiring|wires?|electric(?:al|ity|ian)?|shock|steckdose|sicherung|stromschlag|strom\p{L}*|kabel|leitung|lampe anschlie(?:ß|ss)en|lichtschalter|light switch|charger|ladeger(?:ä|ae)t|lithium|akku|battery|batterie|bleach|ammonia|chlor\p{L}*|drain cleaner|abflussreiniger|rohrreiniger|cleaners?|reiniger|putzmittel|vinegar|essig|descal\p{L}*|entkalk\p{L}*|acid|s(?:ä|ae)ure|solvent|l(?:ö|oe)sungsmittel|medicine|medication|pills?|tablets?|painkillers?|ibuprofen|paracetamol|acetaminophen|aspirin|antibiotic\p{L}*|dose|dosage|overdose|fever|medikament\p{L}*|tabletten?|schmerzmittel|dosis|(?:ü|ue)berdosis|fieber|allerg\p{L}*|insulin|swallow\p{L}*|verschluckt|poison\p{L}*|vergift\p{L}*|giftig|mushrooms?|pilze?|burn(?:s|t)?|verbrannt|verbrennung|ladder|leiter|chainsaw|kettens(?:ä|ae)ge|roof|dach|petrol|gasoline|benzin|spiritus)(?![\p{L}])/iu;

export const couldHurtSomebody = (text: string): boolean => SUBJECTS.test(text);
