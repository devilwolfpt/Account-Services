(function () {
  'use strict';

  function getUid() {
    try {
      var raw = localStorage.getItem('as_sso_session');
      if (!raw) return 'signed-out';
      var payload = JSON.parse(decodeURIComponent(escape(atob(raw))));
      return payload.uid || 'signed-out';
    } catch (_) { return 'signed-out'; }
  }

  var draftKey = 'nai.locationDraft.' + getUid();
  var form = document.getElementById('locationForm');
  if (!form) return;

  function setCustom(selectId, inputId) {
    var select = document.getElementById(selectId);
    var input = document.getElementById(inputId);
    var custom = select.value === 'custom';
    input.classList.toggle('hidden', !custom);
    input.required = custom;
  }

  function selectedPlace() {
    var radio = form.querySelector('input[name="place"]:checked');
    return radio ? radio.value : '';
  }

  function updateWorkerOptions() {
    var place = selectedPlace();
    var section = document.getElementById('workerSection');
    var options = document.getElementById('workerOptions');
    var choices = place === 'Empresa' || place === 'Na Rua'
      ? ['Trabalhador parte time', 'Trabalhador a tempo inteiro']
      : place === 'Escola'
        ? ['Funcionário', 'Membro da direção', 'Professor', 'Estudante', 'Outro']
        : [];
    options.replaceChildren();
    section.hidden = choices.length === 0;
    choices.forEach(function (choice, index) {
      var label = document.createElement('label');
      label.innerHTML = '<input type="radio" name="worker" value="' + choice.replace(/"/g, '&quot;') + '" id="worker' + index + '"><span>' + choice + '</span>';
      options.appendChild(label);
    });
  }

  function updateBuildingSection() {
    var place = selectedPlace();
    document.getElementById('buildingSection').hidden = place !== 'Empresa' && place !== 'Escola' && place !== 'Em casa';
    updateWorkerOptions();
  }

  form.querySelectorAll('input[name="place"]').forEach(function (radio) {
    radio.addEventListener('change', updateBuildingSection);
  });

  function populateRegions(country) {
    var region = document.getElementById('region');
    region.replaceChildren();
    var placeholder = new Option(country ? 'Escolhe uma região' : 'Escolhe primeiro o país', '');
    region.add(placeholder);
    if (country === 'Portugal') {
      ['Norte','Centro','Área Metropolitana de Lisboa','Alentejo','Algarve','Região Autónoma dos Açores','Região Autónoma da Madeira'].forEach(function (value) {
        region.add(new Option(value, value));
      });
    } else if (country) {
      region.add(new Option('Sem regiões pré-definidas nesta versão', ''));
      region.options[region.options.length - 1].disabled = true;
    }
    region.add(new Option('Não encontro…', 'custom'));
    updateRegionAvailability();
  }

  function updateRegionAvailability() {
    var region = document.getElementById('region');
    var hasCountry = Boolean(valueOf('country', 'countryCustom'));
    region.disabled = !hasCountry;
    if (!hasCountry) {
      region.value = '';
      document.getElementById('regionCustom').value = '';
      setCustom('region', 'regionCustom');
    }
  }

  function updateOrganization() {
    var country = valueOf('country', 'countryCustom');
    var region = valueOf('region', 'regionCustom');
    var organization = document.getElementById('organization');
    var selectedValue = organization.value;
    organization.replaceChildren();
    organization.add(new Option(country && region ? 'Sem lista disponível nesta versão' : 'Escolhe país e região primeiro', ''));
    organization.add(new Option('Não encontro…', 'custom'));
    organization.value = selectedValue === 'custom' ? 'custom' : '';
    organization.disabled = !(country && region);
  }

  function valueOf(selectId, customId) {
    var select = document.getElementById(selectId);
    return select.value === 'custom' ? document.getElementById(customId).value.trim() : select.value;
  }

  function updateMapsLink() {
    var country = valueOf('country', 'countryCustom');
    var region = valueOf('region', 'regionCustom');
    var organization = valueOf('organization', 'organizationCustom');
    var street = valueOf('street', 'streetCustom');
    var query = [organization, street, region, country].filter(Boolean).join(', ');
    document.getElementById('mapsLink').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query || 'Portugal');
  }

  [['country','countryCustom'],['region','regionCustom'],['organization','organizationCustom'],['street','streetCustom']].forEach(function (pair) {
    document.getElementById(pair[0]).addEventListener('change', function () {
      setCustom(pair[0], pair[1]);
      if (pair[0] === 'country') {
        document.getElementById('regionCustom').value = '';
        populateRegions(this.value === 'custom' ? 'custom' : this.value);
        setCustom('region', 'regionCustom');
        updateOrganization();
      }
      if (pair[0] === 'region') updateOrganization();
      updateMapsLink();
    });
  });
  document.getElementById('countryCustom').addEventListener('input', function () {
    updateRegionAvailability();
    updateOrganization();
    updateMapsLink();
  });
  document.getElementById('regionCustom').addEventListener('input', function () {
    updateOrganization();
    updateMapsLink();
  });
  ['organizationCustom','streetCustom'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', updateMapsLink);
  });

  function addTimetableRow(data) {
    data = data || {};
    var row = document.createElement('div');
    row.className = 'as-timetable-row';
    row.innerHTML =
      '<div><label>Dia<select class=\"timetable-day\"><option value=\"\">Escolhe</option><option>Segunda-feira</option><option>Terça-feira</option><option>Quarta-feira</option><option>Quinta-feira</option><option>Sexta-feira</option><option>Sábado</option><option>Domingo</option></select></label></div>' +
      '<div><label>Hora<input class=\"timetable-time\" type=\"time\"></label></div>' +
      '<div><label>Sala ou destino<input class=\"timetable-destination\" type=\"text\" placeholder=\"Ex.: Sala 204\"></label></div>' +
      '<div><label>Andar<input class=\"timetable-floor\" type=\"text\" placeholder=\"Ex.: 2.º\"></label></div>' +
      '<button class=\"as-remove-time\" type=\"button\" aria-label=\"Remover este horário\">×</button>';
    row.querySelector('.timetable-day').value = data.day || '';
    row.querySelector('.timetable-time').value = data.time || '';
    row.querySelector('.timetable-destination').value = data.destination || '';
    row.querySelector('.timetable-floor').value = data.floor || '';
    row.querySelector('.as-remove-time').addEventListener('click', function () {
      row.remove();
      if (!document.querySelector('.as-timetable-row')) addTimetableRow();
    });
    document.getElementById('timetableList').appendChild(row);
  }

  document.getElementById('addTimetable').addEventListener('click', function () { addTimetableRow(); });
  document.getElementById('floorPlan').addEventListener('change', function () {
    var preview = document.getElementById('floorPreview');
    var file = this.files && this.files[0];
    preview.textContent = file ? 'Selecionado: ' + file.name : '';
    if (!file) return;
    var image = document.getElementById('mapImage');
    var placeholder = document.querySelector('.as-map-placeholder');
    if (file.type.indexOf('image/') === 0) {
      var reader = new FileReader();
      reader.onload = function () {
        image.src = reader.result;
        image.hidden = false;
        placeholder.hidden = true;
        if (file.size < 1800000) {
          var draft = readDraft();
          draft.floorPlanImage = reader.result;
          draft.floorPlanName = file.name;
          localStorage.setItem(draftKey, JSON.stringify(draft));
        }
      };
      reader.readAsDataURL(file);
    } else {
      image.hidden = true;
      placeholder.hidden = false;
      placeholder.querySelector('strong').textContent = 'PDF selecionado';
      placeholder.querySelector('small').textContent = 'O PDF fica selecionado para esta sessão';
    }
  });

  var mapRotation = 0;
  function rotateMap(delta) {
    mapRotation = (mapRotation + delta + 360) % 360;
    document.getElementById('mapModel').style.setProperty('--map-rotation', mapRotation + 'deg');
  }
  document.getElementById('mapRotateLeft').addEventListener('click', function () { rotateMap(-12); });
  document.getElementById('mapRotateRight').addEventListener('click', function () { rotateMap(12); });
  document.getElementById('mapReset').addEventListener('click', function () { mapRotation = 0; document.getElementById('mapModel').style.setProperty('--map-rotation', '0deg'); });

  function readDraft() {
    try {
      var draft = JSON.parse(localStorage.getItem(draftKey) || '{}');
      if (Object.keys(draft).length) return draft;
      var token = localStorage.getItem('as_sso_session');
      var session = token ? JSON.parse(decodeURIComponent(escape(atob(token)))) : {};
      var profile = session.locationProfile || {};
      return { place: profile.place, worker: profile.worker, country: profile.country, region: profile.region, organization: profile.organization, street: profile.street, destination: profile.destination, floor: profile.floor, timetable: profile.timetable || [] };
    } catch (_) { return {}; }
  }

  function restoreDraft() {
    var draft = readDraft();
    if (draft.place) {
      var place = form.querySelector('input[name="place"][value="' + String(draft.place).replace(/"/g, '') + '"]');
      if (place) place.checked = true;
    }
    updateBuildingSection();
    if (draft.worker) {
      var worker = form.querySelector('input[name="worker"][value="' + String(draft.worker).replace(/"/g, '') + '"]');
      if (worker) worker.checked = true;
    }
    var countryOptions = { Portugal:'Portugal', Espanha:'Espanha', 'França':'França' };
    if (draft.country) {
      var country = document.getElementById('country');
      if (countryOptions[draft.country]) country.value = countryOptions[draft.country];
      else country.value = 'custom';
      if (country.value === 'custom') document.getElementById('countryCustom').value = draft.country;
      setCustom('country','countryCustom');
      populateRegions(country.value);
    }
    if (draft.region) {
      var region = document.getElementById('region');
      var exists = Array.prototype.some.call(region.options, function (option) { return option.value === draft.region; });
      if (exists) region.value = draft.region;
      else { region.value = 'custom'; document.getElementById('regionCustom').value = draft.region; }
      setCustom('region','regionCustom');
    }
    updateOrganization();
    if (draft.organization) {
      var organization = document.getElementById('organization');
      organization.value = 'custom';
      document.getElementById('organizationCustom').value = draft.organization;
      setCustom('organization','organizationCustom');
    }
    if (draft.street) {
      document.getElementById('street').value = 'custom';
      document.getElementById('streetCustom').value = draft.street;
      setCustom('street','streetCustom');
    }
    document.getElementById('timetableList').replaceChildren();
    (draft.timetable && draft.timetable.length ? draft.timetable : (draft.destination || draft.floor ? [{ destination: draft.destination, floor: draft.floor }] : [{}])).forEach(addTimetableRow);
    if (draft.floorPlanName) document.getElementById('floorPreview').textContent = 'Guardado anteriormente: ' + draft.floorPlanName;
    if (draft.floorPlanImage) {
      document.getElementById('mapImage').src = draft.floorPlanImage;
      document.getElementById('mapImage').hidden = false;
      document.querySelector('.as-map-placeholder').hidden = true;
    }
    updateMapsLink();
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var place = form.querySelector('input[name="place"]:checked');
    var worker = form.querySelector('input[name="worker"]:checked');
    if (!place) {
      document.getElementById('saveStatus').textContent = 'Escolhe primeiro onde é o teu local de trabalho.';
      form.querySelector('input[name="place"]').focus();
      return;
    }
    var draft = {
      place: place.value,
      worker: worker ? worker.value : '',
      country: valueOf('country','countryCustom'),
      region: valueOf('region','regionCustom'),
      organization: valueOf('organization','organizationCustom'),
      street: valueOf('street','streetCustom'),
      floorPlanName: document.getElementById('floorPlan').files[0] ? document.getElementById('floorPlan').files[0].name : readDraft().floorPlanName || '',
      floorPlanImage: readDraft().floorPlanImage || '',
      timetable: []
    };
    document.querySelectorAll('.as-timetable-row').forEach(function (row) {
      var entry = {
        day: row.querySelector('.timetable-day').value,
        time: row.querySelector('.timetable-time').value,
        destination: row.querySelector('.timetable-destination').value.trim(),
        floor: row.querySelector('.timetable-floor').value.trim()
      };
      if (entry.day || entry.time || entry.destination || entry.floor) draft.timetable.push(entry);
    });
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
      var status = document.getElementById('saveStatus');
      status.textContent = 'Preferências guardadas neste dispositivo.';
      var authUser = window.firebase && firebase.auth ? firebase.auth().currentUser : null;
      if (authUser && window.firebase && firebase.firestore) {
        firebase.firestore().collection('nai_profiles').doc(authUser.uid).set({ locationProfile: draft, updatedAt: new Date().toISOString() }, { merge: true })
          .then(function () { status.textContent = 'Preferências guardadas na tua conta. A planta fica neste dispositivo.'; })
          .catch(function () { status.textContent = 'Preferências guardadas neste dispositivo. Não foi possível sincronizar com a conta.'; });
      }
    } catch (_) {
      document.getElementById('saveStatus').textContent = 'Não foi possível guardar neste navegador.';
    }
  });

  updateBuildingSection();
  restoreDraft();
})();
