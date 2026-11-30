"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { LangCode } from "./types";

const LANGUAGE_STORAGE_KEY = "yukti_interface_language";
const SPEECH_LANGUAGE_STORAGE_KEY = "yukti_speech_language";

const MESSAGES = {
  "Language": ["Language", "भाषा", "భాష"],
  "English": ["English", "अंग्रेज़ी", "ఆంగ్లం"],
  "Hindi": ["Hindi", "हिन्दी", "హిందీ"],
  "Telugu": ["Telugu", "तेलुगु", "తెలుగు"],
  "Yukti · Restaurant operations": ["Yukti · Restaurant operations", "Yukti · रेस्टोरेंट संचालन", "Yukti · రెస్టారెంట్ నిర్వహణ"],
  "Today’s Revenue": ["Today's Revenue", "आज का राजस्व", "నేటి ఆదాయం"],
  "Cancel": ["Cancel", "रद्द करें", "రద్దు చేయండి"],
  "Your Business. Your Voice. Your Intelligence.": ["Your Business. Your Voice. Your Intelligence.", "आपका व्यवसाय। आपकी आवाज़। आपकी समझ।", "మీ వ్యాపారం. మీ స్వరం. మీ తెలివితేటలు."],
  "Restaurant workspace": ["Restaurant workspace", "रेस्टोरेंट कार्यक्षेत्र", "రెస్టారెంట్ వర్క్‌స్పేస్"],
  "Deccan Spice Kitchen · Sample data": ["Deccan Spice Kitchen · Sample data", "Deccan Spice Kitchen · नमूना डेटा", "Deccan Spice Kitchen · నమూనా డేటా"],
  "Owner": ["Owner", "मालिक", "యజమాని"],
  "Manager": ["Manager", "प्रबंधक", "నిర్వాహకుడు"],
  "Kitchen": ["Kitchen", "रसोई", "వంటగది"],
  "Waiter": ["Waiter", "वेटर", "వెయిటర్"],
  "Sign out": ["Sign out", "साइन आउट", "సైన్ అవుట్"],
  "Offline": ["Offline", "ऑफ़लाइन", "ఆఫ్‌లైన్"],
  "Dismiss": ["Dismiss", "बंद करें", "తీసివేయండి"],
  "Live": ["Live", "सक्रिय", "ప్రత్యక్షం"],
  "Sample data": ["Sample data", "नमूना डेटा", "నమూనా డేటా"],
  "{count} settled today · {pending} pending · {timezone}": [
    "{count} settled today · {pending} pending · {timezone}",
    "आज {count} का भुगतान हुआ · {pending} बाकी · {timezone}",
    "ఈరోజు {count} చెల్లించారు · {pending} పెండింగ్ · {timezone}",
  ],
  "Cash": ["Cash", "नकद", "నగదు"],
  "UPI": ["UPI", "UPI", "UPI"],
  "New Orders": ["New Orders", "नए ऑर्डर", "కొత్త ఆర్డర్లు"],
  "Waiting to start": ["Waiting to start", "शुरू होने की प्रतीक्षा में", "ప్రారంభం కోసం వేచి ఉన్నాయి"],
  "Preparing": ["Preparing", "तैयार हो रहा है", "తయారవుతోంది"],
  "Currently cooking": ["Currently cooking", "अभी पक रहा है", "ప్రస్తుతం వండుతున్నారు"],
  "Ready for Pickup": ["Ready for Pickup", "ले जाने के लिए तैयार", "తీసుకెళ్లడానికి సిద్ధం"],
  "Waiting for waiter": ["Waiting for waiter", "वेटर की प्रतीक्षा में", "వెయిటర్ కోసం వేచి ఉంది"],
  "Ready for pickup": ["Ready for pickup", "ले जाने के लिए तैयार", "తీసుకెళ్లడానికి సిద్ధం"],
  "Ready orders": ["Ready orders", "तैयार ऑर्डर", "సిద్ధమైన ఆర్డర్లు"],
  "Live Kitchen Orders": ["Live Kitchen Orders", "रसोई के लाइव ऑर्डर", "వంటగది లైవ్ ఆర్డర్లు"],
  "{pending} pending · {completed} completed": ["{pending} pending · {completed} completed", "{pending} बाकी · {completed} पूरे", "{pending} పెండింగ్ · {completed} పూర్తయ్యాయి"],
  "Active Orders": ["Active Orders", "चालू ऑर्डर", "యాక్టివ్ ఆర్డర్లు"],
  "In progress / unpaid": ["In progress / unpaid", "जारी / भुगतान बाकी", "ప్రగతిలో / చెల్లించలేదు"],
  "Low Stock Items": ["Low Stock Items", "कम स्टॉक वाली वस्तुएँ", "తక్కువ నిల్వ ఉన్న వస్తువులు"],
  "Below reorder threshold": ["Below reorder threshold", "पुनः ऑर्डर सीमा से कम", "మళ్లీ ఆర్డర్ పరిమితి కంటే తక్కువ"],
  "Pending Approvals": ["Pending Approvals", "लंबित अनुमोदन", "పెండింగ్ ఆమోదాలు"],
  "Manager / Owner sign-off": ["Manager / Owner sign-off", "प्रबंधक / मालिक की मंज़ूरी", "నిర్వాహకుడు / యజమాని ఆమోదం"],
  "Employees & Team": ["Employees & Team", "कर्मचारी और टीम", "ఉద్యోగులు మరియు బృందం"],
  "Team": ["Team", "टीम", "బృందం"],
  "Team Live View": ["Team Live View", "टीम का लाइव दृश्य", "బృందం ప్రత్యక్ష వీక్షణ"],
  "Live operations by role": ["Live operations by role", "भूमिका के अनुसार लाइव गतिविधियाँ", "పాత్ర ఆధారంగా ప్రత్యక్ష కార్యకలాపాలు"],
  "Role Dashboard Selector": ["Role Dashboard Selector", "भूमिका डैशबोर्ड चयन", "పాత్ర డాష్‌బోర్డ్ ఎంపిక"],
  "Business overview": ["Business overview", "व्यवसाय का सारांश", "వ్యాపార సమీక్ష"],
  "Operations, sales and approvals": ["Operations, sales and approvals", "संचालन, बिक्री और अनुमोदन", "కార్యకలాపాలు, అమ్మకాలు, ఆమోదాలు"],
  "Customer orders and order tracking": ["Customer orders and order tracking", "ग्राहक ऑर्डर और ऑर्डर ट्रैकिंग", "కస్టమర్ ఆర్డర్లు, ఆర్డర్ ట్రాకింగ్"],
  "Incoming orders and kitchen queue": ["Incoming orders and kitchen queue", "आने वाले ऑर्डर और रसोई कतार", "వస్తున్న ఆర్డర్లు, వంటగది క్యూ"],
  "Selected": ["Selected", "चुना गया", "ఎంచుకోబడింది"],
  "Staff-role previews are read-only.": ["Staff-role previews are read-only.", "कर्मचारी भूमिका के पूर्वावलोकन केवल देखने के लिए हैं।", "సిబ్బంది పాత్రల ప్రివ్యూలు చూడటానికి మాత్రమే."],
  "Preview": ["Preview", "पूर्वावलोकन", "ప్రివ్యూ"],
  "Role Preview": ["Role Preview", "भूमिका पूर्वावलोकन", "పాత్ర ప్రివ్యూ"],
  "Read-only view — actions are disabled.": ["Read-only view — actions are disabled.", "केवल देखने का दृश्य — कार्रवाइयाँ बंद हैं।", "చూడటానికి మాత్రమే — చర్యలు నిలిపివేయబడ్డాయి."],
  "Explore Yukti — Demo Login": ["Explore Yukti — Demo Login", "Yukti देखें — डेमो लॉगिन", "Yukti చూడండి — డెమో లాగిన్"],
  "Opening public demo…": ["Opening public demo…", "सार्वजनिक डेमो खोला जा रहा है…", "పబ్లిక్ డెమో తెరుస్తోంది…"],
  "Public Demo": ["Public Demo", "सार्वजनिक डेमो", "పబ్లిక్ డెమో"],
  "Demo Workspace Roles": ["Demo Workspace Roles", "डेमो कार्यक्षेत्र की भूमिकाएँ", "డెమో వర్క్‌స్పేస్ పాత్రలు"],
  "Switch demo identities; changes stay in this demo workspace.": ["Switch demo identities; changes stay in this demo workspace.", "डेमो पहचान बदलें; बदलाव इसी डेमो कार्यक्षेत्र में रहेंगे।", "డెమో గుర్తింపులను మార్చండి; మార్పులు ఈ డెమో వర్క్‌స్పేస్‌కే పరిమితం."],
  "This is an isolated demo workspace. Changes affect only this demo.": ["This is an isolated demo workspace. Changes affect only this demo.", "यह अलग डेमो कार्यक्षेत्र है। बदलाव केवल इसी डेमो में होंगे।", "ఇది వేరుచేసిన డెమో వర్క్‌స్పేస్. మార్పులు ఈ డెమోకే పరిమితం."],
  "Reset demo data": ["Reset demo data", "डेमो डेटा रीसेट करें", "డెమో డేటాను రీసెట్ చేయండి"],
  "Demo data restored.": ["Demo data restored.", "डेमो डेटा बहाल कर दिया गया।", "డెమో డేటా పునరుద్ధరించబడింది."],
  "Restore the demo workspace to its initial data?": ["Restore the demo workspace to its initial data?", "क्या डेमो कार्यक्षेत्र को शुरुआती डेटा पर बहाल करें?", "డెమో వర్క్‌స్పేస్‌ను ప్రారంభ డేటాకు పునరుద్ధరించాలా?"],
  "Demo login limit reached. Try again shortly.": ["Demo login limit reached. Try again shortly.", "डेमो लॉगिन सीमा पूरी हो गई। थोड़ी देर बाद फिर कोशिश करें।", "డెమో లాగిన్ పరిమితి చేరింది. కొద్దిసేపటి తర్వాత మళ్లీ ప్రయత్నించండి."],
  "Too many active demo workspaces from this network.": ["Too many active demo workspaces from this network.", "इस नेटवर्क से बहुत अधिक डेमो कार्यक्षेत्र सक्रिय हैं।", "ఈ నెట్‌వర్క్‌లో చాలా డెమో వర్క్‌స్పేస్‌లు सक्रियంగా ఉన్నాయి."],
  "Public demo capacity is temporarily full.": ["Public demo capacity is temporarily full.", "सार्वजनिक डेमो की क्षमता अभी पूरी है।", "పబ్లిక్ డెమో సామర్థ్యం తాత్కాలికంగా పూర్తయింది."],
  "This demo workspace has reached its voice activity limit. Reset the demo to continue.": ["This demo workspace has reached its voice activity limit. Reset the demo to continue.", "इस डेमो की वॉइस गतिविधि सीमा पूरी हो गई है। जारी रखने के लिए डेमो रीसेट करें।", "ఈ డెమో వాయిస్ కార్యకలాపాల పరిమితిని చేరుకుంది. కొనసాగించడానికి డెమోను రీసెట్ చేయండి."],
  "Employee invitations are disabled in the public demo": ["Employee invitations are disabled in the public demo", "सार्वजनिक डेमो में कर्मचारी आमंत्रण बंद हैं", "పబ్లిక్ డెమోలో ఉద్యోగి ఆహ్వానాలు నిలిపివేయబడ్డాయి"],
  "Role switching is only available in a public demo workspace": ["Role switching is only available in a public demo workspace", "भूमिका बदलना केवल सार्वजनिक डेमो में उपलब्ध है", "పాత్ర మార్పు పబ్లిక్ డెమో వర్క్‌స్పేస్‌లో మాత్రమే అందుబాటులో ఉంటుంది"],
  "Only the demo owner can restore demo data": ["Only the demo owner can restore demo data", "केवल डेमो मालिक ही डेमो डेटा बहाल कर सकता है", "డెమో డేటాను డెమో యజమాని మాత్రమే పునరుద్ధరించగలరు"],
  "The demo workspace can only be reset once per minute.": ["The demo workspace can only be reset once per minute.", "डेमो कार्यक्षेत्र को एक मिनट में केवल एक बार रीसेट किया जा सकता है।", "డెమో వర్క్‌స్పేస్‌ను నిమిషానికి ఒకసారి మాత్రమే రీసెట్ చేయవచ్చు."],
  "Demo identities are incomplete and cannot be reset": ["Demo identities are incomplete and cannot be reset", "डेमो पहचान अधूरी हैं और रीसेट नहीं हो सकतीं", "డెమో గుర్తింపులు పూర్తిగా లేవు, రీసెట్ చేయలేము"],
  "Demo service channel is unavailable": ["Demo service channel is unavailable", "डेमो सेवा चैनल उपलब्ध नहीं है", "డెమో సేవా ఛానెల్ అందుబాటులో లేదు"],
  "Your demo session has expired. Start a new demo.": ["Your demo session has expired. Start a new demo.", "आपका डेमो सत्र समाप्त हो गया है। नया डेमो शुरू करें।", "మీ డెమో సెషన్ ముగిసింది. కొత్త డెమోను ప్రారంభించండి."],
  "Return to Owner Dashboard": ["Return to Owner Dashboard", "मालिक डैशबोर्ड पर लौटें", "యజమాని డాష్‌బోర్డ్‌కు తిరిగి వెళ్లండి"],
  "Read-only preview — actions are disabled.": ["Read-only preview — actions are disabled.", "केवल देखने का पूर्वावलोकन — सभी कार्रवाइयाँ बंद हैं।", "చూడటానికి మాత్రమే — చర్యలు నిలిపివేయబడ్డాయి."],
  "Sales today": ["Sales today", "आज की बिक्री", "నేటి అమ్మకాలు"],
  "Manager-recorded sales today": ["Manager-recorded sales today", "प्रबंधकों द्वारा दर्ज आज की बिक्री", "మేనేజర్లు నమోదు చేసిన నేటి అమ్మకాలు"],
  "Payments recorded today": ["Payments recorded today", "आज दर्ज भुगतान", "ఈరోజు నమోదు చేసిన చెల్లింపులు"],
  "Pending purchase requests": ["Pending purchase requests", "लंबित खरीद अनुरोध", "పెండింగ్ కొనుగోలు అభ్యర్థనలు"],
  "Orders created": ["Orders created", "बनाए गए ऑर्डर", "సృష్టించిన ఆర్డర్లు"],
  "Active orders": ["Active orders", "सक्रिय ऑर्डर", "యాక్టివ్ ఆర్డర్లు"],
  "Completed orders": ["Completed orders", "पूरे हुए ऑर्डर", "పూర్తయిన ఆర్డర్లు"],
  "Incoming orders": ["Incoming orders", "आने वाले ऑर्डर", "వస్తున్న ఆర్డర్లు"],
  "Shared kitchen queue": ["Shared kitchen queue", "साझी रसोई कतार", "ఉమ్మడి వంటగది క్యూ"],
  "Recent payment activity": ["Recent payment activity", "हाल की भुगतान गतिविधि", "ఇటీవలి చెల్లింపు కార్యకలాపాలు"],
  "No recent orders.": ["No recent orders.", "कोई हाल का ऑर्डर नहीं।", "ఇటీవలి ఆర్డర్లు లేవు."],
  "No activity yet.": ["No activity yet.", "अभी कोई गतिविधि नहीं।", "ఇంకా కార్యకలాపాలు లేవు."],
  "Live activity is not available.": ["Live activity is not available.", "लाइव गतिविधि उपलब्ध नहीं है।", "ప్రత్యక్ష కార్యకలాపాలు అందుబాటులో లేవు."],
  "Order created by {name}": ["Order created by {name}", "{name} ने ऑर्डर बनाया", "{name} సృష్టించిన ఆర్డర్"],
  "Restaurant members and access roles": ["Restaurant members and access roles", "रेस्टोरेंट सदस्य और पहुँच भूमिकाएँ", "రెస్టారెంట్ సభ్యులు మరియు యాక్సెస్ పాత్రలు"],
  "Employee name": ["Employee name", "कर्मचारी का नाम", "ఉద్యోగి పేరు"],
  "Employee email": ["Employee email", "कर्मचारी का ईमेल", "ఉద్యోగి ఇమెయిల్"],
  "Role": ["Role", "भूमिका", "పాత్ర"],
  "Send employee invitation": ["Send employee invitation", "कर्मचारी को आमंत्रण भेजें", "ఉద్యోగికి ఆహ్వానం పంపండి"],
  "Current employees": ["Current employees", "मौजूदा कर्मचारी", "ప్రస్తుత ఉద్యోగులు"],
  "No employees yet.": ["No employees yet.", "अभी कोई कर्मचारी नहीं है।", "ఇంకా ఉద్యోగులు లేరు."],
  "Pending invitations": ["Pending invitations", "लंबित आमंत्रण", "పెండింగ్ ఆహ్వానాలు"],
  "No pending invitations.": ["No pending invitations.", "कोई आमंत्रण लंबित नहीं है।", "పెండింగ్ ఆహ్వానాలు లేవు."],
  "Email sent": ["Email sent", "ईमेल भेजा गया", "ఇమెయిల్ పంపబడింది"],
  "Development code": ["Development code", "विकास कोड", "డెవలప్‌మెంట్ కోడ్"],
  "Invitation email sent to {email}.": ["Invitation email sent to {email}.", "{email} पर आमंत्रण ईमेल भेजा गया।", "{email}కు ఆహ్వాన ఇమెయిల్ పంపబడింది."],
  "Invitation saved. Share the one-time code with {email}.": ["Invitation saved. Share the one-time code with {email}.", "आमंत्रण सहेजा गया। एक बार इस्तेमाल होने वाला कोड {email} के साथ साझा करें।", "ఆహ్వానం సేవ్ అయింది. ఒకసారి మాత్రమే ఉపయోగించే కోడ్‌ను {email}తో పంచుకోండి."],
  "Email delivery failed. Invitation is saved; share this one-time code with {email}.": ["Email delivery failed. Invitation is saved; share this one-time code with {email}.", "ईमेल नहीं भेजा जा सका। आमंत्रण सहेजा गया है; यह एक बार इस्तेमाल होने वाला कोड {email} के साथ साझा करें।", "ఇమెయిల్ పంపడం విఫలమైంది. ఆహ్వానం సేవ్ అయింది; ఈ ఒక్కసారి కోడ్‌ను {email}తో పంచుకోండి."],
  "Invite role": ["Invite role", "आमंत्रण की भूमिका", "ఆహ్వాన పాత్ర"],
  "Create invite": ["Create invite", "आमंत्रण बनाएँ", "ఆహ్వానం సృష్టించండి"],
  "Invite code: {code} · copy": ["Invite code: {code} · copy", "आमंत्रण कोड: {code} · कॉपी करें", "ఆహ్వాన కోడ్: {code} · కాపీ చేయండి"],
  "Analytics & Business Insights": ["Analytics & Business Insights", "विश्लेषण और व्यावसायिक जानकारी", "విశ్లేషణలు మరియు వ్యాపార సమాచారం"],
  "Live figures from recorded payments & orders": ["Live figures from recorded payments & orders", "दर्ज भुगतानों और ऑर्डर का लाइव विवरण", "నమోదైన చెల్లింపులు మరియు ఆర్డర్ల తాజా వివరాలు"],
  "Last 7 days": ["Last 7 days", "पिछले 7 दिन", "గత 7 రోజులు"],
  "Avg order value": ["Avg order value", "औसत ऑर्डर मूल्य", "సగటు ఆర్డర్ విలువ"],
  "Completion rate": ["Completion rate", "पूर्ति दर", "పూర్తి రేటు"],
  "Most ordered": ["Most ordered", "सबसे ज़्यादा ऑर्डर किया गया", "అత్యధికంగా ఆర్డర్ చేసినది"],
  "Least ordered": ["Least ordered", "सबसे कम ऑर्डर किया गया", "అత్యల్పంగా ఆర్డర్ చేసినది"],
  "No sales yet": ["No sales yet", "अभी तक कोई बिक्री नहीं", "ఇంకా అమ్మకాలు లేవు"],
  "Voice activity · 7 days": ["Voice activity · 7 days", "वॉइस गतिविधि · 7 दिन", "వాయిస్ కార్యకలాపాలు · 7 రోజులు"],
  "{count} updates": ["{count} updates", "{count} अपडेट", "{count} అప్‌డేట్‌లు"],
  "New Order · {table}": ["New Order · {table}", "नया ऑर्डर · {table}", "కొత్త ఆర్డర్ · {table}"],
  "{quantity} × {item} · Total ₹{total}{note}": ["{quantity} × {item} · Total ₹{total}{note}", "{quantity} × {item} · कुल ₹{total}{note}", "{quantity} × {item} · మొత్తం ₹{total}{note}"],
  " · Note: {note}": [" · Note: {note}", " · नोट: {note}", " · గమనిక: {note}"],
  "Order Updated · {table}": ["Order Updated · {table}", "ऑर्डर अपडेट हुआ · {table}", "ఆర్డర్ నవీకరించబడింది · {table}"],
  "Marked as {status}": ["Marked as {status}", "{status} के रूप में चिह्नित", "{status}గా గుర్తించబడింది"],
  "Purchase Request · {item}": ["Purchase Request · {item}", "खरीद अनुरोध · {item}", "కొనుగోలు అభ్యర్థన · {item}"],
  "Requesting {quantity} {unit}{neededBy}": ["Requesting {quantity} {unit}{neededBy}", "{quantity} {unit} का अनुरोध{neededBy}", "{quantity} {unit} అభ్యర్థన{neededBy}"],
  " · Needed {date}": [" · Needed {date}", " · आवश्यक तिथि {date}", " · కావాల్సిన తేదీ {date}"],
  "Low Stock Alert · {item}": ["Low Stock Alert · {item}", "कम स्टॉक की सूचना · {item}", "తక్కువ నిల్వ హెచ్చరిక · {item}"],
  "Reported remaining: {quantity} {unit}": ["Reported remaining: {quantity} {unit}", "बताया गया शेष: {quantity} {unit}", "మిగిలిన నిల్వ: {quantity} {unit}"],
  "Clarification Needed": ["Clarification Needed", "स्पष्टीकरण आवश्यक", "వివరణ అవసరం"],
  "Please repeat with exact item, quantity, and table.": ["Please repeat with exact item, quantity, and table.", "कृपया वस्तु, मात्रा और टेबल स्पष्ट रूप से दोहराएँ।", "దయచేసి వస్తువు, పరిమాణం, టేబుల్ వివరాలను స్పష్టంగా మళ్లీ చెప్పండి."],
  "The requested action is complete.": ["The requested action is complete.", "अनुरोधित कार्रवाई पूरी हुई।", "అభ్యర్థించిన చర్య పూర్తయింది."],
  "Processing speech and order…": ["Processing speech and order…", "आवाज़ और ऑर्डर पर काम हो रहा है…", "మాట మరియు ఆర్డర్‌ను ప్రాసెస్ చేస్తున్నాం…"],
  "Listening… {seconds}s / 60s": ["Listening… {seconds}s / 60s", "सुन रहे हैं… {seconds}s / 60s", "వింటున్నాం… {seconds}s / 60s"],
  "Connecting to microphone…": ["Connecting to microphone…", "माइक्रोफ़ोन से जुड़ रहे हैं…", "మైక్రోఫోన్‌కు కనెక్ట్ అవుతున్నాం…"],
  "Order Created": ["Order Created", "ऑर्डर बन गया", "ఆర్డర్ సృష్టించబడింది"],
  "Clarification needed": ["Clarification needed", "स्पष्टीकरण आवश्यक", "వివరణ అవసరం"],
  "Tap to Speak": ["Tap to Speak", "बोलने के लिए टैप करें", "మాట్లాడటానికి నొక్కండి"],
  "Running local Whisper and extracting the order": ["Running local Whisper and extracting the order", "स्थानीय Whisper से आवाज़ पहचानकर ऑर्डर निकाला जा रहा है", "స్థానిక Whisper ద్వారా మాటను గుర్తించి ఆర్డర్‌ను తీస్తున్నాం"],
  "Speak naturally; recording stops after a short silence": ["Speak naturally; recording stops after a short silence", "स्वाभाविक रूप से बोलें; थोड़ी देर चुप रहने पर रिकॉर्डिंग रुक जाएगी", "సహజంగా మాట్లాడండి; కొద్దిసేపు నిశ్శబ్దం తర్వాత రికార్డింగ్ ఆగుతుంది"],
  "Waiting for microphone access": ["Waiting for microphone access", "माइक्रोफ़ोन की अनुमति की प्रतीक्षा में", "మైక్రోఫోన్ అనుమతి కోసం వేచి ఉంది"],
  "Your order has been sent to the kitchen": ["Your order has been sent to the kitchen", "आपका ऑर्डर रसोई में भेज दिया गया है", "మీ ఆర్డర్ వంటగదికి పంపబడింది"],
  "Please repeat or clarify the item and quantity": ["Please repeat or clarify the item and quantity", "कृपया वस्तु और मात्रा दोहराएँ या स्पष्ट करें", "దయచేసి వస్తువు, పరిమాణాన్ని మళ్లీ చెప్పండి లేదా స్పష్టం చేయండి"],
  "English · Telugu · Hindi": ["English · Telugu · Hindi", "अंग्रेज़ी · तेलुगु · हिन्दी", "ఆంగ్లం · తెలుగు · హిందీ"],
  "Listening to microphone audio… Yukti will submit after you finish speaking.": ["Listening to microphone audio… Yukti will submit after you finish speaking.", "माइक्रोफ़ोन सुन रहा है… आपके बोलना पूरा करने पर Yukti भेज देगा।", "మైక్రోఫోన్ ఆడియో వింటోంది… మీరు మాట్లాడటం పూర్తయ్యాక Yukti పంపిస్తుంది."],
  "Waiting for microphone permission…": ["Waiting for microphone permission…", "माइक्रोफ़ोन अनुमति की प्रतीक्षा में…", "మైక్రోఫోన్ అనుమతి కోసం వేచి ఉంది…"],
  "Transcribing with local Whisper and extracting order details…": ["Transcribing with local Whisper and extracting order details…", "स्थानीय Whisper से लिखित रूप में बदलकर ऑर्डर विवरण निकाला जा रहा है…", "స్థానిక Whisperతో లిప్యంతరీకరించి ఆర్డర్ వివరాలు తీస్తున్నాం…"],
  "Voice notice:": ["Voice notice:", "वॉइस सूचना:", "వాయిస్ సమాచారం:"],
  "Stop recording": ["Stop recording", "रिकॉर्डिंग रोकें", "రికార్డింగ్ ఆపండి"],
  "Start voice recording": ["Start voice recording", "वॉइस रिकॉर्डिंग शुरू करें", "వాయిస్ రికార్డింగ్ ప్రారంభించండి"],
  "Signed in as": ["Signed in as", "के रूप में साइन इन", "గా సైన్ ఇన్ చేశారు"],
  "Voice channel": ["Voice channel", "वॉइस चैनल", "వాయిస్ ఛానెల్"],
  "Selected language": ["Selected language", "चुनी गई भाषा", "ఎంచుకున్న భాష"],
  "Whisper language": ["Whisper language", "Whisper की भाषा", "Whisper భాష"],
  "Unknown": ["Unknown", "अज्ञात", "తెలియదు"],
  "Raw Whisper transcript · original language": ["Raw Whisper transcript · original language", "Whisper का मूल भाषा वाला कच्चा पाठ", "Whisper ముడి లిప్యంతరీకరణ · అసలు భాష"],
  "(No transcript returned)": ["(No transcript returned)", "(कोई लिखित पाठ नहीं मिला)", "(లిప్యంతరీకరణ రాలేదు)"],
  "Extracted order": ["Extracted order", "निकाला गया ऑर्डर", "తీసిన ఆర్డర్"],
  "Table:": ["Table:", "टेबल:", "టేబుల్:"],
  "Not identified": ["Not identified", "पहचान नहीं हुई", "గుర్తించలేదు"],
  "Quantity not identified": ["Quantity not identified", "मात्रा की पहचान नहीं हुई", "పరిమాణం గుర్తించలేదు"],
  "No dish or item was extracted.": ["No dish or item was extracted.", "कोई व्यंजन या वस्तु नहीं निकली।", "వంటకం లేదా వస్తువు గుర్తించబడలేదు."],
  "Menu matches": ["Menu matches", "मेन्यू से मेल", "మెనూతో సరిపోలినవి"],
  "None": ["None", "कोई नहीं", "ఏవీ లేవు"],
  "Unmatched items": ["Unmatched items", "मेल न खाने वाली वस्तुएँ", "సరిపోని వస్తువులు"],
  "Parser clarification: {question}": ["Parser clarification: {question}", "पार्सर का स्पष्टीकरण: {question}", "పార్సర్ వివరణ: {question}"],
  "Undo ({seconds}s)": ["Undo ({seconds}s)", "वापस लें ({seconds}s)", "రద్దు చేయండి ({seconds}s)"],
  "Voice Sample Clips (No-Mic Fallback)": ["Voice Sample Clips (No-Mic Fallback)", "नमूना वॉइस क्लिप (माइक्रोफ़ोन न होने पर)", "వాయిస్ నమూనాలు (మైక్ లేనప్పుడు)"],
  "Hide": ["Hide", "छिपाएँ", "దాచండి"],
  "Show": ["Show", "दिखाएँ", "చూపండి"],
  "Custom command (e.g. Table 5 four biryani, no onion)…": ["Custom command (e.g. Table 5 four biryani, no onion)…", "कस्टम कमांड (जैसे: टेबल 5, चार बिरयानी, प्याज़ नहीं)…", "కస్టమ్ ఆదేశం (ఉదా: టేబుల్ 5, నాలుగు బిర్యానీలు, ఉల్లిపాయ వద్దు)…"],
  "Send": ["Send", "भेजें", "పంపండి"],
  "Team Voice Feed": ["Team Voice Feed", "टीम वॉइस फ़ीड", "బృంద వాయిస్ ఫీడ్"],
  "Original speech + live translated captions": ["Original speech + live translated captions", "मूल आवाज़ और लाइव अनुवादित कैप्शन", "అసలు మాట + ప్రత్యక్ష అనువాద శీర్షికలు"],
  "Refresh": ["Refresh", "रीफ़्रेश करें", "రిఫ్రెష్ చేయండి"],
  "Loading voice feed...": ["Loading voice feed...", "वॉइस फ़ीड लोड हो रही है…", "వాయిస్ ఫీడ్ లోడ్ అవుతోంది…"],
  "No voice clips recorded yet. Hold the teal mic button or play a sample clip above.": ["No voice clips recorded yet. Hold the teal mic button or play a sample clip above.", "अभी कोई वॉइस क्लिप रिकॉर्ड नहीं हुई। माइक्रोफ़ोन बटन दबाकर रखें या ऊपर की नमूना क्लिप चलाएँ।", "ఇంకా వాయిస్ క్లిప్‌లు రికార్డ్ కాలేదు. మైక్ బటన్‌ను నొక్కి పట్టుకోండి లేదా పై నమూనా క్లిప్‌ను ప్లే చేయండి."],
  "Staff": ["Staff", "कर्मचारी", "సిబ్బంది"],
  "Delete": ["Delete", "हटाएँ", "తొలగించండి"],
  "(Audio stored — STT key not set)": ["(Audio stored — STT key not set)", "(ऑडियो सहेजा गया — वाक्-पहचान कुंजी सेट नहीं है)", "(ఆడియో నిల్వైంది — STT కీ సెట్ చేయలేదు)"],
  "{language} Caption": ["{language} Caption", "{language} कैप्शन", "{language} శీర్షిక"],
  "Purchase Approvals (Red-Tier Guardrail)": ["Purchase Approvals (Red-Tier Guardrail)", "खरीद अनुमोदन (उच्च जोखिम की सुरक्षा)", "కొనుగోలు ఆమోదాలు (అధిక ప్రమాద స్థాయి రక్షణ)"],
  "Protected by server RBAC — only Manager or Owner can approve": ["Protected by server RBAC — only Manager or Owner can approve", "सर्वर की भूमिका-आधारित अनुमति से सुरक्षित — केवल प्रबंधक या मालिक मंज़ूर कर सकते हैं", "సర్వర్ పాత్ర-ఆధారిత నియంత్రణతో రక్షితం — నిర్వాహకుడు లేదా యజమాని మాత్రమే ఆమోదించగలరు"],
  "{count} Pending": ["{count} Pending", "{count} लंबित", "{count} పెండింగ్"],
  "All purchase requests are clear. Try the “Stock & Purchase” clip to raise one by voice.": ["All purchase requests are clear. Try the “Stock & Purchase” clip to raise one by voice.", "सभी खरीद अनुरोध पूरे हैं। आवाज़ से नया अनुरोध करने के लिए “स्टॉक और खरीद” क्लिप आज़माएँ।", "కొనుగోలు అభ్యర్థనలు ఏవీ పెండింగ్‌లో లేవు. వాయిస్ ద్వారా అభ్యర్థించడానికి “స్టాక్ మరియు కొనుగోలు” క్లిప్‌ను ప్రయత్నించండి."],
  "Needs Sign-Off": ["Needs Sign-Off", "मंज़ूरी आवश्यक", "ఆమోదం అవసరం"],
  "Needed by: {date}": ["Needed by: {date}", "आवश्यक तिथि: {date}", "కావాల్సిన తేదీ: {date}"],
  "Next delivery": ["Next delivery", "अगली डिलीवरी", "తదుపరి డెలివరీ"],
  "Approve": ["Approve", "मंज़ूर करें", "ఆమోదించండి"],
  "Reject": ["Reject", "अस्वीकार करें", "తిరస్కరించండి"],
  "Purchase request history": ["Purchase request history", "खरीद अनुरोध इतिहास", "కొనుగోలు అభ్యర్థన చరిత్ర"],
  "Kitchen Order Queue": ["Kitchen Order Queue", "रसोई ऑर्डर कतार", "వంటగది ఆర్డర్ క్యూ"],
  "My Order Statuses": ["My Order Statuses", "मेरे ऑर्डर की स्थिति", "నా ఆర్డర్ల స్థితి"],
  "Live Orders & Billing ({count})": ["Live Orders & Billing ({count})", "लाइव ऑर्डर और बिलिंग ({count})", "లైవ్ ఆర్డర్లు మరియు బిల్లింగ్ ({count})"],
  "Payments & History ({count} pending)": ["Payments & History ({count} pending)", "भुगतान और इतिहास ({count} लंबित)", "చెల్లింపులు మరియు చరిత్ర ({count} పెండింగ్)"],
  "Stock & Menu ({count})": ["Stock & Menu ({count})", "स्टॉक और मेन्यू ({count})", "నిల్వ మరియు మెనూ ({count})"],
  "Default Method": ["Default Method", "डिफ़ॉल्ट तरीका", "డిఫాల్ట్ విధానం"],
  "{role} workspace": ["{role} workspace", "{role} कार्यक्षेत्र", "{role} వర్క్‌స్పేస్"],
  "All ({count})": ["All ({count})", "सभी ({count})", "అన్నీ ({count})"],
  "Pending Payment ({count})": ["Pending Payment ({count})", "भुगतान लंबित ({count})", "చెల్లింపు పెండింగ్ ({count})"],
  "Paid ({count})": ["Paid ({count})", "भुगतान हुआ ({count})", "చెల్లించారు ({count})"],
  "Unpaid": ["Unpaid", "भुगतान बाकी", "చెల్లించలేదు"],
  "Paid": ["Paid", "भुगतान हुआ", "చెల్లించారు"],
  "Paid · {method}": ["Paid · {method}", "भुगतान हुआ · {method}", "చెల్లించారు · {method}"],
  "Note: {note}": ["Note: {note}", "नोट: {note}", "గమనిక: {note}"],
  "Placed by {name}": ["Placed by {name}", "{name} ने ऑर्डर दिया", "{name} ఆర్డర్ చేశారు"],
  "Paid by {method}": ["Paid by {method}", "भुगतान का तरीका: {method}", "చెల్లింపు విధానం: {method}"],
  "Kitchen status": ["Kitchen status", "रसोई की स्थिति", "వంటగది స్థితి"],
  "Order status": ["Order status", "ऑर्डर की स्थिति", "ఆర్డర్ స్థితి"],
  "Live order": ["Live order", "लाइव ऑर्डर", "లైవ్ ఆర్డర్"],
  "Updating...": ["Updating...", "अपडेट हो रहा है…", "నవీకరిస్తోంది…"],
  "Ready": ["Ready", "तैयार", "సిద్ధం"],
  "Recording...": ["Recording...", "दर्ज हो रहा है…", "నమోదవుతోంది…"],
  "Mark Paid": ["Mark Paid", "भुगतान दर्ज करें", "చెల్లింపును నమోదు చేయండి"],
  "✓ Settled": ["✓ Settled", "✓ भुगतान पूरा", "✓ చెల్లింపు పూర్తయింది"],
  "Low Stock": ["Low Stock", "कम स्टॉक", "తక్కువ నిల్వ"],
  "Healthy": ["Healthy", "पर्याप्त स्टॉक", "సరిపడా నిల్వ"],
  "Stock": ["Stock", "स्टॉक", "నిల్వ"],
  "Save stock": ["Save stock", "स्टॉक सहेजें", "నిల్వను సేవ్ చేయండి"],
  "Configure recipe ingredients": ["Configure recipe ingredients", "रेसिपी की सामग्री तय करें", "వంటకం పదార్థాలను అమర్చండి"],
  "Choose ingredient": ["Choose ingredient", "सामग्री चुनें", "పదార్థాన్ని ఎంచుకోండి"],
  "Quantity per {item}": ["Quantity per {item}", "{item} के लिए मात्रा", "{item}కు కావాల్సిన పరిమాణం"],
  "Remove ingredient": ["Remove ingredient", "सामग्री हटाएँ", "పదార్థాన్ని తొలగించండి"],
  "Add ingredient": ["Add ingredient", "सामग्री जोड़ें", "పదార్థాన్ని జోడించండి"],
  "Save recipe": ["Save recipe", "रेसिपी सहेजें", "వంటకాన్ని సేవ్ చేయండి"],
  "Kitchen Voice Channel": ["Kitchen Voice Channel", "रसोई वॉइस चैनल", "వంటగది వాయిస్ ఛానెల్"],
  "Say “Table 4 ready” or report stock levels by voice": ["Say “Table 4 ready” or report stock levels by voice", "“टेबल 4 तैयार” बोलें या आवाज़ से स्टॉक बताएँ", "“టేబుల్ 4 సిద్ధం” అని చెప్పండి లేదా వాయిస్‌తో నిల్వను తెలియజేయండి"],
  "Report low stock or mark orders ready by voice": ["Report low stock or mark orders ready by voice", "आवाज़ से कम स्टॉक बताएँ या ऑर्डर तैयार चिह्नित करें", "వాయిస్‌తో తక్కువ నిల్వను తెలియజేయండి లేదా ఆర్డర్ సిద్ధంగా గుర్తించండి"],
  "Pending Bills": ["Pending Bills", "लंबित बिल", "పెండింగ్ బిల్లులు"],
  "{count} unpaid order": ["{count} unpaid order", "{count} ऑर्डर का भुगतान बाकी", "{count} ఆర్డర్‌కు చెల్లింపు పెండింగ్"],
  "{count} settled today": ["{count} settled today", "आज {count} भुगतान पूरे", "ఈరోజు {count} చెల్లింపులు పూర్తయ్యాయి"],
  "Cash Today": ["Cash Today", "आज नकद", "ఈరోజు నగదు"],
  "{count} cash payment": ["{count} cash payment", "{count} नकद भुगतान", "{count} నగదు చెల్లింపు"],
  "UPI Today": ["UPI Today", "आज UPI", "ఈరోజు UPI"],
  "{count} UPI payment": ["{count} UPI payment", "{count} UPI भुगतान", "{count} UPI చెల్లింపు"],
  "Pending Payments": ["Pending Payments", "लंबित भुगतान", "పెండింగ్ చెల్లింపులు"],
  "Select Cash or UPI and settle unpaid orders": ["Select Cash or UPI and settle unpaid orders", "नकद या UPI चुनकर बकाया ऑर्डर का भुगतान दर्ज करें", "నగదు లేదా UPI ఎంచుకుని పెండింగ్ ఆర్డర్లను చెల్లించండి"],
  "Pending": ["Pending", "लंबित", "పెండింగ్"],
  "All orders are settled. No pending payments right now.": ["All orders are settled. No pending payments right now.", "सभी ऑर्डर का भुगतान पूरा है। अभी कोई भुगतान लंबित नहीं है।", "అన్ని ఆర్డర్ల చెల్లింపులు పూర్తయ్యాయి. ప్రస్తుతం పెండింగ్ చెల్లింపులు లేవు."],
  "Payment method for {order}": ["Payment method for {order}", "{order} के लिए भुगतान का तरीका", "{order} చెల్లింపు విధానం"],
  "Mark Paid ({method})": ["Mark Paid ({method})", "भुगतान दर्ज करें ({method})", "చెల్లింపును నమోదు చేయండి ({method})"],
  "Transaction History": ["Transaction History", "लेन-देन इतिहास", "లావాదేవీల చరిత్ర"],
  "Settled payments recorded in the backend ledger": ["Settled payments recorded in the backend ledger", "बैकएंड खाते में दर्ज पूरे भुगतान", "బ్యాకెండ్ లెడ్జర్‌లో నమోదైన చెల్లింపులు"],
  "All": ["All", "सभी", "అన్నీ"],
  "No {method} transactions recorded yet.": ["No {method} transactions recorded yet.", "अभी तक कोई {method} लेन-देन दर्ज नहीं है।", "ఇంకా {method} లావాదేవీలు నమోదు కాలేదు."],
  "Recorded by {name} ({role})": ["Recorded by {name} ({role})", "{name} ({role}) ने दर्ज किया", "{name} ({role}) నమోదు చేశారు"],
  "Before you continue": ["Before you continue", "आगे बढ़ने से पहले", "కొనసాగించే ముందు"],
  "Voice recording consent": ["Voice recording consent", "वॉइस रिकॉर्डिंग की सहमति", "వాయిస్ రికార్డింగ్ సమ్మతి"],
  "Yukti records short voice updates for transcription and team coordination. Audio clips are stored temporarily and expire after 24 hours.": ["Yukti records short voice updates for transcription and team coordination. Audio clips are stored temporarily and expire after 24 hours.", "Yukti लिखित रूपांतरण और टीम समन्वय के लिए छोटे वॉइस अपडेट रिकॉर्ड करता है। ऑडियो क्लिप अस्थायी रूप से रखी जाती हैं और 24 घंटे बाद हट जाती हैं।", "లిప్యంతరీకరణ మరియు బృంద సమన్వయం కోసం Yukti చిన్న వాయిస్ అప్‌డేట్‌లను రికార్డ్ చేస్తుంది. ఆడియో క్లిప్‌లు తాత్కాలికంగా నిల్వై 24 గంటల తర్వాత తొలగించబడతాయి."],
  "I understand and consent to voice capture for this demo.": ["I understand and consent to voice capture for this demo.", "मैं इस डेमो के लिए वॉइस रिकॉर्डिंग को समझता/समझती हूँ और सहमति देता/देती हूँ।", "ఈ డెమో కోసం వాయిస్ రికార్డింగ్‌ను అర్థం చేసుకుని సమ్మతిస్తున్నాను."],
  "Continue": ["Continue", "जारी रखें", "కొనసాగించండి"],
  "Could not save your consent.": ["Could not save your consent.", "आपकी सहमति सहेजी नहीं जा सकी।", "మీ సమ్మతిని సేవ్ చేయలేకపోయాం."],
  "Your restaurant": ["Your restaurant", "आपका रेस्टोरेंट", "మీ రెస్టారెంట్"],
  "Create your account": ["Create your account", "अपना खाता बनाएँ", "మీ ఖాతాను సృష్టించండి"],
  "Welcome back": ["Welcome back", "वापसी पर स्वागत है", "తిరిగి స్వాగతం"],
  "Create owner account": ["Create owner account", "मालिक का खाता बनाएँ", "యజమాని ఖాతాను సృష్టించండి"],
  "Activate invitation": ["Activate invitation", "आमंत्रण सक्रिय करें", "ఆహ్వానాన్ని సక్రియం చేయండి"],
  "Activate account": ["Activate account", "खाता सक्रिय करें", "ఖాతాను సక్రియం చేయండి"],
  "Activation code": ["Activation code", "सक्रियण कोड", "సక్రియీకరణ కోడ్"],
  "Loading your workspace…": ["Loading your workspace…", "आपका कार्यक्षेत्र लोड हो रहा है…", "మీ వర్క్‌స్పేస్ లోడ్ అవుతోంది…"],
  "Unable to verify your account": ["Unable to verify your account", "आपका खाता सत्यापित नहीं हो सका", "మీ ఖాతాను ధృవీకరించలేకపోయాం"],
  "Try again": ["Try again", "फिर कोशिश करें", "మళ్లీ ప్రయత్నించండి"],
  "Set your password": ["Set your password", "अपना पासवर्ड बनाएँ", "మీ పాస్‌వర్డ్‌ను సెట్ చేయండి"],
  "Your name": ["Your name", "आपका नाम", "మీ పేరు"],
  "Email": ["Email", "ईमेल", "ఇమెయిల్"],
  "Password": ["Password", "पासवर्ड", "పాస్‌వర్డ్"],
  "Please wait…": ["Please wait…", "कृपया प्रतीक्षा करें…", "దయచేసి వేచి ఉండండి…"],
  "Sign in": ["Sign in", "साइन इन करें", "సైన్ ఇన్ చేయండి"],
  "Create restaurant": ["Create restaurant", "रेस्टोरेंट बनाएँ", "రెస్టారెంట్ సృష్టించండి"],
  "Join a team": ["Join a team", "टीम से जुड़ें", "బృందంలో చేరండి"],
  "Staff invite code": ["Staff invite code", "कर्मचारी आमंत्रण कोड", "సిబ్బంది ఆహ్వాన కోడ్"],
  "Restaurant name": ["Restaurant name", "रेस्टोरेंट का नाम", "రెస్టారెంట్ పేరు"],
  "Join restaurant": ["Join restaurant", "रेस्टोरेंट से जुड़ें", "రెస్టారెంట్‌లో చేరండి"],
  "Authentication failed": ["Authentication failed", "प्रमाणीकरण विफल हुआ", "ధృవీకరణ విఫలమైంది"],
  "Audio recording is not supported by this browser.": ["Audio recording is not supported by this browser.", "यह ब्राउज़र ऑडियो रिकॉर्डिंग का समर्थन नहीं करता।", "ఈ బ్రౌజర్ ఆడియో రికార్డింగ్‌కు మద్దతు ఇవ్వదు."],
  "No audio captured — please try again.": ["No audio captured — please try again.", "ऑडियो रिकॉर्ड नहीं हुआ — कृपया फिर कोशिश करें।", "ఆడియో రికార్డ్ కాలేదు — మళ్లీ ప్రయత్నించండి."],
  "Processing…": ["Processing…", "प्रक्रिया जारी है…", "ప్రాసెస్ అవుతోంది…"],
  "Recording {seconds}s — release to send": ["Recording {seconds}s — release to send", "{seconds}s रिकॉर्ड हो रहा है — भेजने के लिए छोड़ें", "{seconds}s రికార్డవుతోంది — పంపడానికి వదలండి"],
  "Hold to Speak": ["Hold to Speak", "बोलने के लिए दबाकर रखें", "మాట్లాడటానికి నొక్కి పట్టుకోండి"],
  "Release to transcribe & execute": ["Release to transcribe & execute", "लिखित रूपांतरण और कार्रवाई के लिए छोड़ें", "లిప్యంతరీకరణ, చర్య కోసం వదలండి"],
  "LIVE": ["LIVE", "लाइव", "లైవ్"],
  "Voice update sent.": ["Voice update sent.", "वॉइस अपडेट भेज दिया गया।", "వాయిస్ అప్‌డేట్ పంపబడింది."],
  "Could not send voice update.": ["Could not send voice update.", "वॉइस अपडेट नहीं भेजा जा सका।", "వాయిస్ అప్‌డేట్ పంపలేకపోయాం."],
  "Please accept voice recording consent before using Push-to-Talk.": ["Please accept voice recording consent before using Push-to-Talk.", "पुश-टू-टॉक इस्तेमाल करने से पहले वॉइस रिकॉर्डिंग की सहमति दें।", "పుష్-టు-టాక్ ఉపయోగించే ముందు వాయిస్ రికార్డింగ్‌కు సమ్మతించండి."],
  "Today’s sales": ["Today's sales", "आज की बिक्री", "నేటి అమ్మకాలు"],
  "Paid orders": ["Paid orders", "भुगतान किए गए ऑर्डर", "చెల్లించిన ఆర్డర్లు"],
  "Pending approvals": ["Pending approvals", "लंबित अनुमोदन", "పెండింగ్ ఆమోదాలు"],
  "Items needing a manager review": ["Items needing a manager review", "प्रबंधक की समीक्षा वाली वस्तुएँ", "నిర్వాహకుడి సమీక్ష అవసరమైన అంశాలు"],
  "Recent orders": ["Recent orders", "हाल के ऑर्डर", "ఇటీవలి ఆర్డర్లు"],
  "No orders yet.": ["No orders yet.", "अभी कोई ऑर्डर नहीं।", "ఇంకా ఆర్డర్లు లేవు."],
  "Stock overview": ["Stock overview", "स्टॉक की जानकारी", "నిల్వ వివరాలు"],
  "{count} products": ["{count} products", "{count} उत्पाद", "{count} ఉత్పత్తులు"],
  "Low stock": ["Low stock", "कम स्टॉक", "తక్కువ నిల్వ"],
  "In stock": ["In stock", "स्टॉक में उपलब्ध", "నిల్వలో ఉంది"],
  "Approvals": ["Approvals", "अनुमोदन", "ఆమోదాలు"],
  "{count} pending": ["{count} pending", "{count} लंबित", "{count} పెండింగ్"],
  "Nothing needs approval right now.": ["Nothing needs approval right now.", "अभी किसी अनुमोदन की ज़रूरत नहीं है।", "ప్రస్తుతం ఆమోదించాల్సినవి ఏవీ లేవు."],
  "Voice Command Channel": ["Voice Command Channel", "वॉइस कमांड चैनल", "వాయిస్ కమాండ్ ఛానెల్"],
  "Privacy Gate · {role}": ["Privacy Gate · {role}", "गोपनीयता अनुमति · {role}", "గోప్యత అనుమతి · {role}"],
  "Push-to-Talk Privacy & Consent": ["Push-to-Talk Privacy & Consent", "पुश-टू-टॉक गोपनीयता और सहमति", "పుష్-టు-టాక్ గోప్యత మరియు సమ్మతి"],
  "Yukti listens only after you tap the talk button and stops when you finish speaking. No background listening. Voice clips auto-delete after 24 hours and are never used for AI training or staff scoring.": ["Yukti listens only after you tap the talk button and stops when you finish speaking. No background listening. Voice clips auto-delete after 24 hours and are never used for AI training or staff scoring.", "Yukti केवल बोलने का बटन दबाने पर सुनता है और आपके बोलना पूरा करने पर रुक जाता है। बैकग्राउंड में नहीं सुनता। वॉइस क्लिप 24 घंटे बाद अपने-आप हट जाती हैं और AI प्रशिक्षण या कर्मचारी मूल्यांकन में इस्तेमाल नहीं होतीं।", "మీరు మాట్లాడే బటన్‌ను నొక్కిన తర్వాత మాత్రమే Yukti వింటుంది; మీరు మాట్లాడటం పూర్తయ్యాక ఆగుతుంది. బ్యాక్‌గ్రౌండ్‌లో వినదు. వాయిస్ క్లిప్‌లు 24 గంటల తర్వాత తొలగించబడతాయి; AI శిక్షణ లేదా సిబ్బంది మూల్యాంకనానికి ఉపయోగించబడవు."],
  "Accept & Enable Voice": ["Accept & Enable Voice", "स्वीकारें और वॉइस चालू करें", "అంగీకరించి వాయిస్‌ను ప్రారంభించండి"],
  "Purchase request {decision}d by {role}.": ["Purchase request {decision}d by {role}.", "{role} ने खरीद अनुरोध {decision} किया।", "{role} కొనుగోలు అభ్యర్థనను {decision} చేశారు."],
  "Access Denied (403): {role} cannot {decision} purchase requests. Switch to Manager or Owner.": ["Access Denied (403): {role} cannot {decision} purchase requests. Switch to Manager or Owner.", "पहुँच अस्वीकृत (403): {role} खरीद अनुरोध {decision} नहीं कर सकते। प्रबंधक या मालिक की भूमिका चुनें।", "యాక్సెస్ నిరాకరించబడింది (403): {role} కొనుగోలు అభ్యర్థనలను {decision} చేయలేరు. నిర్వాహకుడు లేదా యజమాని పాత్రకు మారండి."],
  "Order {order} is already paid ({method}).": ["Order {order} is already paid ({method}).", "ऑर्डर {order} का भुगतान पहले ही हो चुका है ({method})।", "ఆర్డర్ {order}కు ఇప్పటికే చెల్లించారు ({method})."],
  "Payment recorded via {method} · Today’s Sales: ₹{total}": ["Payment recorded via {method} · Today's Sales: ₹{total}", "{method} से भुगतान दर्ज हुआ · आज की बिक्री: ₹{total}", "{method} ద్వారా చెల్లింపు నమోదు · నేటి అమ్మకాలు: ₹{total}"],
  "Order was already paid via {method} · Today’s Sales: ₹{total}": ["Order was already paid via {method} · Today's Sales: ₹{total}", "ऑर्डर का भुगतान पहले ही {method} से हुआ · आज की बिक्री: ₹{total}", "ఆర్డర్‌కు ఇప్పటికే {method} ద్వారా చెల్లించారు · నేటి అమ్మకాలు: ₹{total}"],
  "{order} marked {status}.": ["{order} marked {status}.", "{order} को {status} चिह्नित किया गया।", "{order} {status}గా గుర్తించబడింది."],
  "Purchase request rejected": ["Purchase request rejected", "खरीद अनुरोध अस्वीकार हुआ", "కొనుగోలు అభ్యర్థన తిరస్కరించబడింది"],
  "Purchase request approved": ["Purchase request approved", "खरीद अनुरोध मंज़ूर हुआ", "కొనుగోలు అభ్యర్థన ఆమోదించబడింది"],
  "Action undone": ["Action undone", "कार्रवाई वापस ली गई", "చర్య రద్దు చేయబడింది"],
  "Voice transmission failed": ["Voice transmission failed", "वॉइस ट्रांसमिशन विफल हुआ", "వాయిస్ ప్రసారం విఫలమైంది"],
  "Unable to load account": ["Unable to load account", "खाता लोड नहीं हो सका", "ఖాతాను లోడ్ చేయలేకపోయాం"],
  "Unable to connect to backend": ["Unable to connect to backend", "बैकएंड से कनेक्ट नहीं हो सका", "బ్యాకెండ్‌కు కనెక్ట్ కాలేకపోయాం"],
  "Could not update order": ["Could not update order", "ऑर्डर अपडेट नहीं हो सका", "ఆర్డర్‌ను నవీకరించలేకపోయాం"],
  "Could not update stock": ["Could not update stock", "स्टॉक अपडेट नहीं हो सका", "నిల్వను నవీకరించలేకపోయాం"],
  "Could not save recipe": ["Could not save recipe", "रेसिपी सहेजी नहीं जा सकी", "వంటకాన్ని సేవ్ చేయలేకపోయాం"],
  "Could not create invite": ["Could not create invite", "आमंत्रण नहीं बनाया जा सका", "ఆహ్వానాన్ని సృష్టించలేకపోయాం"],
  "Could not save consent": ["Could not save consent", "सहमति सहेजी नहीं जा सकी", "సమ్మతిని సేవ్ చేయలేకపోయాం"],
  "Failed to mark paid": ["Failed to mark paid", "भुगतान दर्ज नहीं हो सका", "చెల్లింపును నమోదు చేయలేకపోయాం"],
  "Delete failed": ["Delete failed", "हटाया नहीं जा सका", "తొలగింపు విఫలమైంది"],
  "Failed to {action}": ["Failed to {action}", "{action} विफल हुआ", "{action} విఫలమైంది"],
  "Request failed": ["Request failed", "अनुरोध विफल हुआ", "అభ్యర్థన విఫలమైంది"],
  "Audio capture could not be closed cleanly. Please reload and try again.": ["Audio capture could not be closed cleanly. Please reload and try again.", "ऑडियो कैप्चर ठीक से बंद नहीं हुआ। पेज फिर लोड करके कोशिश करें।", "ఆడియో క్యాప్చర్ సరిగా మూసుకోలేదు. పేజీని మళ్లీ లోడ్ చేసి ప్రయత్నించండి."],
  "Audio capture could not be stopped cleanly. Please reload and try again.": ["Audio capture could not be stopped cleanly. Please reload and try again.", "ऑडियो कैप्चर ठीक से रुक नहीं पाया। पेज फिर लोड करके कोशिश करें।", "ఆడియో క్యాప్చర్ సరిగా ఆగలేదు. పేజీని మళ్లీ లోడ్ చేసి ప్రయత్నించండి."],
  "No speech was detected. Move closer to the microphone and try again.": ["No speech was detected. Move closer to the microphone and try again.", "आवाज़ नहीं मिली। माइक्रोफ़ोन के पास जाकर फिर कोशिश करें।", "మాట గుర్తించలేదు. మైక్రోఫోన్‌కు దగ్గరగా వెళ్లి మళ్లీ ప్రయత్నించండి."],
  "No microphone audio samples were captured. Check microphone access and try again.": ["No microphone audio samples were captured. Check microphone access and try again.", "माइक्रोफ़ोन से ऑडियो नहीं मिला। अनुमति जाँचकर फिर कोशिश करें।", "మైక్రోఫోన్ ఆడియో నమూనాలు రాలేదు. యాక్సెస్‌ను తనిఖీ చేసి మళ్లీ ప్రయత్నించండి."],
  "The recording was too short to contain speech. Record for at least half a second and try again.": ["The recording was too short to contain speech. Record for at least half a second and try again.", "रिकॉर्डिंग बहुत छोटी थी। कम-से-कम आधा सेकंड रिकॉर्ड करके फिर कोशिश करें।", "రికార్డింగ్ చాలా చిన్నది. కనీసం అర సెకను రికార్డ్ చేసి మళ్లీ ప్రయత్నించండి."],
  "No audible speech was captured. Check your microphone input level and try again.": ["No audible speech was captured. Check your microphone input level and try again.", "सुनाई देने वाली आवाज़ रिकॉर्ड नहीं हुई। माइक्रोफ़ोन स्तर जाँचकर फिर कोशिश करें।", "వినిపించే మాట రికార్డ్ కాలేదు. మైక్రోఫోన్ స్థాయిని తనిఖీ చేసి మళ్లీ ప్రయత్నించండి."],
  "The audio capture could not be finalized.": ["The audio capture could not be finalized.", "ऑडियो रिकॉर्डिंग पूरी नहीं की जा सकी।", "ఆడియో క్యాప్చర్‌ను పూర్తి చేయలేకపోయాం."],
  "Microphone capture is unavailable in this browser. Use Yukti in Chrome over HTTPS or localhost.": ["Microphone capture is unavailable in this browser. Use Yukti in Chrome over HTTPS or localhost.", "इस ब्राउज़र में माइक्रोफ़ोन उपलब्ध नहीं है। Yukti को HTTPS या localhost पर Chrome में खोलें।", "ఈ బ్రౌజర్‌లో మైక్రోఫోన్ అందుబాటులో లేదు. Yuktiని HTTPS లేదా localhostలో Chromeతో తెరవండి."],
  "No active microphone audio track was found. Check your microphone and try again.": ["No active microphone audio track was found. Check your microphone and try again.", "सक्रिय माइक्रोफ़ोन ऑडियो ट्रैक नहीं मिला। माइक्रोफ़ोन जाँचकर फिर कोशिश करें।", "యాక్టివ్ మైక్రోఫోన్ ఆడియో ట్రాక్ కనబడలేదు. మైక్రోఫోన్‌ను తనిఖీ చేసి మళ్లీ ప్రయత్నించండి."],
  "The microphone disconnected during recording. Check the device and try again.": ["The microphone disconnected during recording. Check the device and try again.", "रिकॉर्डिंग के दौरान माइक्रोफ़ोन डिस्कनेक्ट हो गया। डिवाइस जाँचकर फिर कोशिश करें।", "రికార్డింగ్ సమయంలో మైక్రోఫోన్ డిస్‌కనెక్ట్ అయింది. పరికరాన్ని తనిఖీ చేసి మళ్లీ ప్రయత్నించండి."],
  "Microphone permission was denied. Allow microphone access for Yukti in Chrome site settings and try again.": ["Microphone permission was denied. Allow microphone access for Yukti in Chrome site settings and try again.", "माइक्रोफ़ोन अनुमति नहीं मिली। Chrome की साइट सेटिंग में Yukti को अनुमति देकर फिर कोशिश करें।", "మైక్రోఫోన్ అనుమతి నిరాకరించబడింది. Chrome సైట్ సెట్టింగ్‌లలో Yuktiకి అనుమతి ఇచ్చి మళ్లీ ప్రయత్నించండి."],
  "No microphone was found. Connect or select a microphone, then try again.": ["No microphone was found. Connect or select a microphone, then try again.", "माइक्रोफ़ोन नहीं मिला। माइक्रोफ़ोन जोड़ें या चुनें और फिर कोशिश करें।", "మైక్రోఫోన్ కనబడలేదు. మైక్రోఫోన్‌ను కనెక్ట్ లేదా ఎంచుకుని మళ్లీ ప్రయత్నించండి."],
  "The microphone could not be started. Check whether another app is using it and try again.": ["The microphone could not be started. Check whether another app is using it and try again.", "माइक्रोफ़ोन शुरू नहीं हुआ। जाँचें कि कोई दूसरा ऐप इसका उपयोग तो नहीं कर रहा, फिर कोशिश करें।", "మైక్రోఫోన్ ప్రారంభం కాలేదు. మరొక యాప్ ఉపయోగిస్తోందేమో తనిఖీ చేసి మళ్లీ ప్రయత్నించండి."],
  "The microphone could not be started. Check your device and permission settings.": ["The microphone could not be started. Check your device and permission settings.", "माइक्रोफ़ोन शुरू नहीं हुआ। डिवाइस और अनुमति सेटिंग जाँचें।", "మైక్రోఫోన్ ప్రారంభం కాలేదు. పరికరం మరియు అనుమతి సెట్టింగ్‌లను తనిఖీ చేయండి."],
  "STT backend is not configured — clip saved safely. Use a Voice Sample Clip below.": ["STT backend is not configured — clip saved safely. Use a Voice Sample Clip below.", "STT बैकएंड सेट नहीं है — क्लिप सुरक्षित सहेजी गई। नीचे नमूना वॉइस क्लिप इस्तेमाल करें।", "STT బ్యాకెండ్ అమర్చలేదు — క్లిప్ సురక్షితంగా సేవ్ అయింది. కింద వాయిస్ నమూనాను ఉపయోగించండి."],
  "STT backend not configured — clip saved safely. Tap any Voice Sample Clip below to test live action extraction.": ["STT backend not configured — clip saved safely. Tap any Voice Sample Clip below to test live action extraction.", "STT बैकएंड सेट नहीं है — क्लिप सुरक्षित सहेजी गई। कार्रवाई जाँचने के लिए नीचे कोई नमूना क्लिप टैप करें।", "STT బ్యాకెండ్ అమర్చలేదు — క్లిప్ సురక్షితంగా సేవ్ అయింది. చర్యను పరీక్షించడానికి కింద వాయిస్ నమూనాను నొక్కండి."],
  "No speech detected in the recording — please speak clearly and try again.": ["No speech detected in the recording — please speak clearly and try again.", "रिकॉर्डिंग में आवाज़ नहीं मिली — स्पष्ट बोलकर फिर कोशिश करें।", "రికార్డింగ్‌లో మాట గుర్తించలేదు — స్పష్టంగా మాట్లాడి మళ్లీ ప్రయత్నించండి."],
  "Held for clarification: {question}": ["Held for clarification: {question}", "स्पष्टीकरण के लिए रोका गया: {question}", "వివరణ కోసం నిలిపివేశారు: {question}"],
  "Please accept the voice recording privacy notice to unlock Push-to-Talk.": ["Please accept the voice recording privacy notice to unlock Push-to-Talk.", "पुश-टू-टॉक चालू करने के लिए वॉइस रिकॉर्डिंग गोपनीयता सूचना स्वीकार करें।", "పుష్-టు-టాక్‌ను ప్రారంభించడానికి వాయిస్ రికార్డింగ్ గోప్యతా సమాచారాన్ని అంగీకరించండి."],
  "No orders available": ["No orders available", "कोई ऑर्डर उपलब्ध नहीं", "ఆర్డర్లు అందుబాటులో లేవు"],
  "Payment method": ["Payment method", "भुगतान का तरीका", "చెల్లింపు విధానం"],
  "Ingredient {number} for {item}": ["Ingredient {number} for {item}", "{item} के लिए सामग्री {number}", "{item} కోసం పదార్థం {number}"],
  "Take voice orders in English or Telugu": ["Take voice orders in English or Telugu", "अंग्रेज़ी या तेलुगु में आवाज़ से ऑर्डर लें", "ఆంగ్లం లేదా తెలుగులో వాయిస్ ఆర్డర్లు తీసుకోండి"],
  "Auto": ["Auto", "स्वचालित", "ఆటో"],
  "Green": ["Green", "हरा", "ఆకుపచ్చ"],
  "Amber": ["Amber", "पीला", "కాషాయం"],
  "Red": ["Red", "लाल", "ఎరుపు"],
  "Hold": ["Hold", "रोकें", "నిలిపివేయండి"],
  "Applied": ["Applied", "लागू", "అమలైంది"],
  "Approved": ["Approved", "मंज़ूर", "ఆమోదించబడింది"],
  "Rejected": ["Rejected", "अस्वीकृत", "తిరస్కరించబడింది"],
  "Undone": ["Undone", "वापस लिया", "రద్దు చేయబడింది"],
  "Held": ["Held", "रोक दिया", "నిలిపివేయబడింది"],
  "Request failed: {detail}": ["Request failed: {detail}", "अनुरोध विफल हुआ: {detail}", "అభ్యర్థన విఫలమైంది: {detail}"],
  "Yukti — Voice Operations Workspace": ["Yukti — Voice Operations Workspace", "Yukti — वॉइस संचालन कार्यक्षेत्र", "Yukti — వాయిస్ నిర్వహణ వర్క్‌స్పేస్"],
  "New": ["New", "नया", "కొత్త"],
  "Served": ["Served", "परोसा गया", "వడ్డించారు"],
  "No transactions recorded yet.": ["No transactions recorded yet.", "अभी तक कोई लेन-देन दर्ज नहीं है।", "ఇంకా లావాదేవీలు నమోదు కాలేదు."],
  "Counter ↔ Kitchen": ["Counter ↔ Kitchen", "काउंटर ↔ रसोई", "కౌంటర్ ↔ వంటగది"],
  "Managers & Stock": ["Managers & Stock", "प्रबंधक और स्टॉक", "నిర్వాహకులు మరియు నిల్వ"],
  "Voice request diagnostics": ["Voice request diagnostics", "वॉइस अनुरोध की जानकारी", "వాయిస్ అభ్యర్థన వివరాలు"],
  "Hindi-Mix Order": ["Hindi-Mix Order", "हिंदी-मिश्रित ऑर्डर", "హిందీ-మిశ్రమ ఆర్డర్"],
  "Telugu + Note": ["Telugu + Note", "तेलुगु + टिप्पणी", "తెలుగు + గమనిక"],
  "Kitchen Ready": ["Kitchen Ready", "रसोई का ऑर्डर तैयार", "వంటగది ఆర్డర్ సిద్ధం"],
  "Stock & Purchase": ["Stock & Purchase", "स्टॉक और खरीद", "నిల్వ మరియు కొనుగోలు"],
  "Telugu-Mix Order": ["Telugu-Mix Order", "तेलुगु-मिश्रित ऑर्डर", "తెలుగు-మిశ్రమ ఆర్డర్"],
  "Voice access enabled for {role}.": ["Voice access enabled for {role}.", "{role} के लिए वॉइस सुविधा चालू है।", "{role} కోసం వాయిస్ సదుపాయం ప్రారంభమైంది."],
  "Ready for pickup: {orders}": ["Ready for pickup: {orders}", "ले जाने के लिए तैयार: {orders}", "తీసుకెళ్లడానికి సిద్ధం: {orders}"],
  "Order {order} is already paid via {method}.": ["Order {order} is already paid via {method}.", "ऑर्डर {order} का भुगतान पहले ही {method} से हो चुका है।", "{order} ఆర్డర్‌కు ఇప్పటికే {method} ద్వారా చెల్లించారు."],
  "Payment recorded via {method}. Today’s sales: ₹{total}": ["Payment recorded via {method}. Today’s sales: ₹{total}", "{method} से भुगतान दर्ज हुआ। आज की बिक्री: ₹{total}", "{method} ద్వారా చెల్లింపు నమోదు. నేటి అమ్మకాలు: ₹{total}"],
  "Order {order} marked {status}.": ["Order {order} marked {status}.", "ऑर्डर {order} की स्थिति {status} की गई।", "{order} ఆర్డర్‌ను {status}గా గుర్తించారు."],
  "Stock quantity updated.": ["Stock quantity updated.", "स्टॉक की मात्रा अपडेट हुई।", "నిల్వ పరిమాణం నవీకరించబడింది."],
  "Ingredient consumption saved for this menu item.": ["Ingredient consumption saved for this menu item.", "इस मेन्यू आइटम की सामग्री की मात्रा सहेजी गई।", "ఈ మెనూ అంశానికి పదార్థ వినియోగం సేవ్ చేయబడింది."],
  "One-time {role} invite created.": ["One-time {role} invite created.", "{role} के लिए एक बार इस्तेमाल होने वाला आमंत्रण बनाया गया।", "{role} కోసం ఒకసారి ఉపయోగించే ఆహ్వానం సృష్టించబడింది."],
  "Voice transmission deleted and audit-logged.": ["Voice transmission deleted and audit-logged.", "वॉइस ट्रांसमिशन हटाकर ऑडिट लॉग में दर्ज किया गया।", "వాయిస్ ప్రసారం తొలగించి ఆడిట్‌లో నమోదు చేయబడింది."],
  "Access Denied (403): Only the Owner can delete voice records.": ["Access Denied (403): Only the Owner can delete voice records.", "पहुँच अस्वीकृत (403): केवल मालिक वॉइस रिकॉर्ड हटा सकते हैं।", "యాక్సెస్ నిరాకరించబడింది (403): యజమాని మాత్రమే వాయిస్ రికార్డులను తొలగించగలరు."],
  "Purchase request {decision} by {role}.": ["Purchase request {decision} by {role}.", "{role} ने खरीद अनुरोध {decision} किया।", "{role} కొనుగోలు అభ్యర్థనను {decision} చేశారు."],
  "Purchase request approved by {role}.": ["Purchase request approved by {role}.", "{role} ने खरीद अनुरोध मंज़ूर किया।", "{role} కొనుగోలు అభ్యర్థనను ఆమోదించారు."],
  "Purchase request rejected by {role}.": ["Purchase request rejected by {role}.", "{role} ने खरीद अनुरोध अस्वीकार किया।", "{role} కొనుగోలు అభ్యర్థనను తిరస్కరించారు."],
  "Action undone within 30s safety window.": ["Action undone within 30s safety window.", "30 सेकंड की सुरक्षा अवधि में कार्रवाई वापस ली गई।", "30 సెకన్ల భద్రతా వ్యవధిలో చర్య రద్దు చేయబడింది."],
} satisfies Record<string, readonly [string, string, string]>;

export type TranslationKey = keyof typeof MESSAGES;
export type TranslationValues = Record<string, string | number>;
export type UiMessage =
  | { key: TranslationKey; values?: TranslationValues }
  | { raw: string };
export type Translate = (key: TranslationKey, values?: TranslationValues) => string;

function isLanguage(value: string | null): value is LangCode {
  return value === "en" || value === "hi" || value === "te";
}

function formatMessage(template: string, values?: TranslationValues): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (placeholder, key: string) =>
    values && key in values ? String(values[key]) : placeholder
  );
}

export function translate(language: LangCode, key: TranslationKey, values?: TranslationValues): string {
  const index = language === "en" ? 0 : language === "hi" ? 1 : 2;
  return formatMessage(MESSAGES[key][index], values);
}

type I18nContextValue = {
  language: LangCode;
  speechLanguage: LangCode;
  setLanguage: (language: LangCode) => void;
  setSpeechLanguage: (language: LangCode) => void;
  t: Translate;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LangCode>("en");
  const [speechLanguage, setSpeechLanguageState] = useState<LangCode>("en");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const savedLanguage = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    const savedSpeechLanguage = localStorage.getItem(SPEECH_LANGUAGE_STORAGE_KEY);
    const initialLanguage = isLanguage(savedLanguage) ? savedLanguage : "en";
    setLanguageState(initialLanguage);
    setSpeechLanguageState(
      isLanguage(savedSpeechLanguage) ? savedSpeechLanguage : initialLanguage
    );
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    document.documentElement.lang = language;
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  }, [hydrated, language]);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(SPEECH_LANGUAGE_STORAGE_KEY, speechLanguage);
  }, [hydrated, speechLanguage]);

  useEffect(() => {
    const syncLanguage = (event: StorageEvent) => {
      if (event.key === LANGUAGE_STORAGE_KEY && isLanguage(event.newValue)) {
        setLanguageState(event.newValue);
        setSpeechLanguageState(event.newValue);
      }
      if (event.key === SPEECH_LANGUAGE_STORAGE_KEY && isLanguage(event.newValue)) {
        setSpeechLanguageState(event.newValue);
      }
    };
    window.addEventListener("storage", syncLanguage);
    return () => window.removeEventListener("storage", syncLanguage);
  }, []);

  const setLanguage = useCallback((next: LangCode) => {
    setLanguageState(next);
    setSpeechLanguageState(next);
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    localStorage.setItem(SPEECH_LANGUAGE_STORAGE_KEY, next);
  }, []);

  const setSpeechLanguage = useCallback((next: LangCode) => {
    setSpeechLanguageState(next);
    localStorage.setItem(SPEECH_LANGUAGE_STORAGE_KEY, next);
  }, []);

  const t = useCallback<Translate>(
    (key, values) => translate(language, key, values),
    [language]
  );
  const value = useMemo(
    () => ({ language, speechLanguage, setLanguage, setSpeechLanguage, t }),
    [language, speechLanguage, setLanguage, setSpeechLanguage, t]
  );

  return (
    <I18nContext.Provider value={value}>
      <title>{translate(language, "Yukti — Voice Operations Workspace")}</title>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useI18n must be used within I18nProvider");
  }
  return context;
}

export function renderUiMessage(message: UiMessage, t: Translate): string {
  return "key" in message ? t(message.key, message.values) : message.raw;
}

export function makeUiMessage(text: string, t?: Translate, wrapUnknownError = false): UiMessage {
  if (text === "Failed to fetch") {
    return { key: "Unable to connect to backend" };
  }
  if (Object.prototype.hasOwnProperty.call(MESSAGES, text)) {
    return { key: text as TranslationKey };
  }

  const translateRole = (role: string) => {
    const roleKey: Record<string, TranslationKey> = {
      owner: "Owner",
      manager: "Manager",
      kitchen: "Kitchen",
      waiter: "Waiter",
    };
    return t ? t(roleKey[role.toLowerCase()] ?? "Staff") : role;
  };
  const translateDecision = (decision: string) =>
    t ? t(decision.toLowerCase() === "approve" || decision.toLowerCase() === "approved" ? "Approve" : "Reject") : decision;
  const translateMethod = (method: string) =>
    t ? t(method.toLowerCase() === "upi" ? "UPI" : "Cash") : method;

  const purchaseDecision = text.match(/^Purchase request (approved|rejected) by (.+)\.$/i);
  if (purchaseDecision) {
    return {
      key: purchaseDecision[1].toLowerCase() === "approved"
        ? "Purchase request approved by {role}."
        : "Purchase request rejected by {role}.",
      values: { role: translateRole(purchaseDecision[2]) },
    };
  }

  const dynamicPatterns: Array<[RegExp, TranslationKey, (match: RegExpMatchArray) => TranslationValues]> = [
    [/^Ready for pickup: (.+)$/i, "Ready for pickup: {orders}", (match) => ({ orders: match[1] })],
    [/^Held for clarification: (.+)$/i, "Held for clarification: {question}", (match) => ({ question: match[1] })],
    [/^Voice access enabled for (.+)\.$/i, "Voice access enabled for {role}.", (match) => ({ role: translateRole(match[1]) })],
    [/^One-time (.+) invite created\.$/i, "One-time {role} invite created.", (match) => ({ role: translateRole(match[1]) })],
    [/^Access Denied \(403\): (.+) cannot (approve|reject|undo) purchase requests\. Switch to Manager or Owner\.$/i, "Access Denied (403): {role} cannot {decision} purchase requests. Switch to Manager or Owner.", (match) => ({ role: translateRole(match[1]), decision: translateDecision(match[2]) })],
    [/^Order (.+) is already paid via (CASH|UPI)\.$/i, "Order {order} is already paid via {method}.", (match) => ({ order: match[1], method: translateMethod(match[2]) })],
    [/^Order (.+) marked (preparing|ready|served)\.$/i, "Order {order} marked {status}.", (match) => ({ order: match[1], status: t ? t(match[2].toLowerCase() === "preparing" ? "Preparing" : match[2].toLowerCase() === "served" ? "Served" : "Ready") : match[2] })],
    [/^Payment recorded via (CASH|UPI) · Today'?s Sales: ₹(.+)$/i, "Payment recorded via {method} · Today’s Sales: ₹{total}", (match) => ({ method: translateMethod(match[1]), total: match[2] })],
    [/^Order was already paid via (CASH|UPI) · Today'?s Sales: ₹(.+)$/i, "Order was already paid via {method} · Today’s Sales: ₹{total}", (match) => ({ method: translateMethod(match[1]), total: match[2] })],
  ];

  for (const [pattern, key, valuesForMatch] of dynamicPatterns) {
    const match = text.match(pattern);
    if (match) return { key, values: valuesForMatch(match) };
  }
  if (wrapUnknownError) {
    return { key: "Request failed: {detail}", values: { detail: text } };
  }
  return { raw: text };
}

export function formatLocalizedDate(
  value: string | number | Date,
  language: LangCode
): string {
  const locale = language === "hi" ? "hi-IN" : language === "te" ? "te-IN" : "en-IN";
  return new Date(value).toLocaleString(locale);
}
